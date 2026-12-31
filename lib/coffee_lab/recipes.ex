defmodule CoffeeLab.Recipes do
  @moduledoc "Recipe identity, immutable revisions and idempotent saves."

  import Ecto.Query

  alias CoffeeLab.Repo
  alias CoffeeLab.Recipes.{Baseline, PublicDemo, Recipe, RecipeRevision, SaveReceipt, Serializer}

  def baseline do
    if public_demo?(), do: PublicDemo.recipe(), else: Baseline.recipe()
  end

  def public_demo?, do: Application.get_env(:coffee_lab, :public_demo, false)

  def persistence_available?,
    do: not public_demo?() and Application.get_env(:coffee_lab, :start_repo, true)

  @doc "Return the latest revision of each matching recipe, up to the requested limit."
  def list_recipes(opts \\ []) do
    query = Keyword.get(opts, :query, "")
    query = if valid_text?(query), do: query |> String.trim() |> String.slice(0, 120), else: ""
    trashed? = Keyword.get(opts, :trashed, false) == true
    limit = Keyword.get(opts, :limit, 30)
    limit = if is_integer(limit), do: min(max(limit, 1), 50), else: 30

    if persistence_available?() do
      latest =
        from v in RecipeRevision,
          group_by: v.recipe_id,
          select: %{recipe_id: v.recipe_id, number: max(v.number)}

      pattern = "%" <> escape_like(query) <> "%"

      Repo.all(
        from r in Recipe,
          join: l in subquery(latest),
          on: l.recipe_id == r.id,
          join: v in RecipeRevision,
          on: v.recipe_id == r.id and v.number == l.number,
          where: is_nil(r.trashed_at) != ^trashed?,
          where:
            ilike(r.slug, ^pattern) or ilike(v.title, ^pattern) or ilike(v.bean, ^pattern) or
              fragment("?->'dripper'->>'model' ILIKE ?", v.equipment, ^pattern),
          order_by: [asc: v.title, asc: r.slug],
          limit: ^limit,
          select: {r.slug, v}
      )
      |> Enum.map(fn {slug, revision} -> Serializer.dto(slug, revision) end)
    else
      d = baseline()
      q = String.downcase(query)

      if not trashed? and
           String.contains?(
             String.downcase(
               d["title"] <> " " <> d["recipe_slug"] <> " " <> d["equipment"]["dripper"]["model"]
             ),
             q
           ),
         do: [d],
         else: []
    end
  end

  defp escape_like(q),
    do:
      q
      |> String.replace("\\", "\\\\")
      |> String.replace("%", "\\%")
      |> String.replace("_", "\\_")

  @doc "Fetch an exact immutable revision, or the most recent revision by default."
  def get_recipe(slug, revision \\ :latest)

  def get_recipe(slug, revision) do
    case get_recipe_for_timer(slug, revision) do
      {:ok, recipe, _identity} -> {:ok, recipe}
      error -> error
    end
  end

  @doc "Fetch a timer DTO and its immutable database identity without exposing that identity in the DTO."
  def get_recipe_for_timer(slug, revision)
      when is_binary(slug) and
             (revision == :latest or (is_integer(revision) and revision in 1..2_147_483_647)) do
    if valid_text?(slug), do: get_recipe_with_identity(slug, revision), else: {:error, :not_found}
  end

  def get_recipe_for_timer(_, _), do: {:error, :not_found}

  defp get_recipe_with_identity(slug, revision) do
    if persistence_available?() do
      query =
        from r in Recipe,
          join: v in assoc(r, :revisions),
          where: r.slug == ^slug and is_nil(r.trashed_at),
          order_by: [desc: v.number],
          limit: 1,
          select: {r.slug, v}

      query =
        if revision == :latest,
          do: query,
          else: from([_r, v] in query, where: v.number == ^revision)

      case Repo.one(query) do
        nil -> {:error, :not_found}
        {slug, v} -> {:ok, Serializer.dto(slug, v), {v.id, v.inserted_at}}
      end
    else
      d = baseline()

      if d["recipe_slug"] == slug and revision in [:latest, d["revision"]],
        do: {:ok, d, nil},
        else: {:error, :not_found}
    end
  end

  @doc "Return a recipe’s revisions in descending revision order."
  def history(slug) when is_binary(slug) do
    if valid_text?(slug), do: history_impl(slug), else: {:error, :not_found}
  end

  def history(_), do: {:error, :not_found}

  defp history_impl(slug) do
    if persistence_available?() do
      revisions =
        Repo.all(
          from r in Recipe,
            join: v in assoc(r, :revisions),
            where: r.slug == ^slug and is_nil(r.trashed_at),
            order_by: [desc: v.number],
            select: v
        )

      if revisions == [],
        do: {:error, :not_found},
        else: {:ok, Enum.map(revisions, &Serializer.dto(slug, &1))}
    else
      with {:ok, dto} <- get_recipe(slug), do: {:ok, [dto]}
    end
  end

  @doc """
  Create a recipe when the expected revision is zero, or append a new revision.

  Reusing a request ID with identical content returns the original saved revision.
  Reusing it with different content returns a request conflict. A stale expected
  revision returns a revision conflict instead of overwriting another edit.
  """
  def save_recipe(request_id, dto, expected_revision \\ 0)

  def save_recipe(request_id, %{"recipe_slug" => slug} = dto, expected_revision)
      when is_binary(request_id) and byte_size(request_id) in 1..128 and is_binary(slug) and
             is_integer(expected_revision) and expected_revision in 0..2_147_483_646 do
    unless persistence_available?() do
      {:error, :database_unavailable}
    else
      with true <-
             valid_text?(request_id) and String.trim(request_id) != "" and valid_json?(dto, 0),
           {:ok, _} <-
             Ecto.Changeset.apply_action(Recipe.changeset(%Recipe{}, %{slug: slug}), :insert),
           {:ok, attrs} <- Serializer.attrs(dto),
           {:ok, revision} <-
             Ecto.Changeset.apply_action(
               RecipeRevision.changeset(%RecipeRevision{}, attrs),
               :insert
             ) do
        digest = Serializer.digest(slug, revision, expected_revision)
        save_transaction(request_id, slug, expected_revision, attrs, digest)
      else
        false -> {:error, :invalid_request}
        {:error, reason} -> {:error, reason}
      end
    end
  end

  def save_recipe(_, _, _), do: {:error, :invalid_request}

  defp valid_text?(s), do: is_binary(s) and String.valid?(s) and not String.contains?(s, <<0>>)

  defp valid_json?(_, depth) when depth > 8, do: false

  defp valid_json?(value, depth) when is_map(value) do
    Enum.all?(value, fn {key, v} -> valid_text?(key) and valid_json?(v, depth + 1) end)
  end

  defp valid_json?(value, depth) when is_list(value),
    do: Enum.all?(value, &valid_json?(&1, depth + 1))

  defp valid_json?(value, _) when is_binary(value), do: valid_text?(value)
  defp valid_json?(value, _), do: is_number(value) or is_boolean(value) or is_nil(value)

  defp save_transaction(request_id, slug, expected_revision, attrs, digest) do
    Repo.transact(fn ->
      # A conflicting insert waits for the concurrent transaction.
      # The next query can then read the committed receipt.
      now = DateTime.utc_now() |> DateTime.truncate(:second)

      Repo.insert_all(SaveReceipt, [%{request_id: request_id, digest: digest, inserted_at: now}],
        on_conflict: :nothing,
        conflict_target: [:request_id]
      )

      receipt =
        Repo.one!(from r in SaveReceipt, where: r.request_id == ^request_id, lock: "FOR UPDATE")

      cond do
        receipt.digest != digest ->
          {:error, :request_conflict}

        receipt.recipe_revision_id ->
          saved = Repo.get!(RecipeRevision, receipt.recipe_revision_id)
          {:ok, Serializer.dto(slug, saved)}

        true ->
          with {:ok, saved} <- persist_revision(slug, expected_revision, attrs, now),
               {:ok, _} <-
                 receipt |> Ecto.Changeset.change(recipe_revision_id: saved.id) |> Repo.update() do
            {:ok, Serializer.dto(slug, saved)}
          end
      end
    end)
  end

  defp persist_revision(slug, 0, attrs, now) do
    case Repo.insert_all(Recipe, [%{slug: slug, inserted_at: now, updated_at: now}],
           on_conflict: :nothing,
           conflict_target: [:slug],
           returning: [:id]
         ) do
      {1, [%Recipe{id: id}]} ->
        insert_revision(id, 1, attrs)

      {0, _} ->
        case Repo.one(from r in Recipe, where: r.slug == ^slug, lock: "FOR UPDATE") do
          %Recipe{trashed_at: %DateTime{}} -> {:error, :recipe_trashed}
          _ -> {:error, :revision_conflict}
        end
    end
  end

  defp persist_revision(slug, expected, attrs, _now) do
    recipe = Repo.one(from r in Recipe, where: r.slug == ^slug, lock: "FOR UPDATE")

    case recipe do
      nil ->
        {:error, :not_found}

      %Recipe{trashed_at: %DateTime{}} ->
        {:error, :recipe_trashed}

      r ->
        if latest_number(r.id) == expected,
          do: insert_revision(r.id, expected + 1, attrs),
          else: {:error, :revision_conflict}
    end
  end

  def create_recipe(slug, attrs) do
    Repo.transact(fn ->
      with {:ok, recipe} <- Repo.insert(Recipe.changeset(%Recipe{}, %{slug: slug})),
           {:ok, revision} <- insert_revision(recipe.id, 1, attrs) do
        {:ok, {recipe, revision}}
      end
    end)
  end

  @doc "Move an entire recipe to Trash without removing its history."
  def trash_recipe(slug), do: change_trash_state(slug, true)

  @doc "Return a recipe from Trash with all of its revisions and observations."
  def restore_recipe(slug), do: change_trash_state(slug, false)

  defp change_trash_state(slug, trashed?) when is_binary(slug) do
    cond do
      not valid_text?(slug) or byte_size(slug) not in 1..80 ->
        {:error, :invalid_request}

      not persistence_available?() ->
        {:error, :database_unavailable}

      true ->
        Repo.transact(fn ->
          case Repo.one(from r in Recipe, where: r.slug == ^slug, lock: "FOR UPDATE") do
            nil ->
              {:error, :not_found}

            recipe ->
              if is_nil(recipe.trashed_at) == not trashed? do
                {:ok, recipe}
              else
                timestamp = if trashed?, do: DateTime.utc_now() |> DateTime.truncate(:second)
                recipe |> Ecto.Changeset.change(trashed_at: timestamp) |> Repo.update()
              end
          end
        end)
    end
  end

  defp change_trash_state(_, _), do: {:error, :invalid_request}

  def get_recipe_by_slug(slug),
    do: Repo.one(from r in Recipe, where: r.slug == ^slug and is_nil(r.trashed_at))

  def get_revision(recipe_id, number),
    do:
      Repo.one(
        from v in RecipeRevision,
          join: r in Recipe,
          on: v.recipe_id == r.id,
          where: r.id == ^recipe_id and v.number == ^number and is_nil(r.trashed_at)
      )

  @doc "Append a revision only if the expected revision is still current."
  def append_revision(recipe_id, expected_revision, attrs) do
    Repo.transact(fn ->
      # A parent row lock serializes revision allocation, including concurrent writers.
      recipe = Repo.one(from r in Recipe, where: r.id == ^recipe_id, lock: "FOR UPDATE")

      with %Recipe{trashed_at: nil} <- recipe,
           ^expected_revision <- latest_number(recipe.id) do
        insert_revision(recipe.id, expected_revision + 1, attrs)
      else
        nil -> {:error, :not_found}
        %Recipe{} -> {:error, :recipe_trashed}
        _number -> {:error, :revision_conflict}
      end
    end)
  end

  defp latest_number(recipe_id) do
    Repo.one(from r in RecipeRevision, where: r.recipe_id == ^recipe_id, select: max(r.number))
  end

  defp insert_revision(recipe_id, number, attrs) do
    %RecipeRevision{recipe_id: recipe_id, number: number}
    |> RecipeRevision.changeset(attrs)
    |> Repo.insert()
  end
end
