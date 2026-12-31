defmodule CoffeeLab.Brews do
  @moduledoc "Measured brew history, separate from simulated results."

  import Ecto.Query
  alias CoffeeLab.{Repo, Recipes}
  alias CoffeeLab.Brews.Brew
  alias CoffeeLab.Recipes.{Recipe, RecipeRevision}

  # Internal callers that represent a new observation can omit an identity.
  # External submissions must supply a stable caller-generated identity.
  def log_brew(slug, revision_number, attrs),
    do: log_brew(Ecto.UUID.generate(), slug, revision_number, attrs)

  @doc """
  Record an observation against the exact recipe revision.

  Retrying the same request returns the original observation. Changing data
  under an existing request ID produces a conflict.
  """
  def log_brew(request_id, slug, revision_number, attrs, revision_identity \\ nil)

  def log_brew(request_id, slug, revision_number, attrs, revision_identity)
      when is_binary(request_id) and byte_size(request_id) in 1..128 and
             is_binary(slug) and is_integer(revision_number) and revision_number > 0 and
             is_map(attrs) do
    cond do
      not String.valid?(request_id) or String.trim(request_id) == "" or
          String.contains?(request_id, <<0>>) ->
        {:error, :invalid_request}

      not Recipes.persistence_available?() ->
        {:error, :database_unavailable}

      true ->
        Repo.transact(fn ->
          recipe = Repo.one(from r in Recipe, where: r.slug == ^slug, lock: "FOR UPDATE")

          with %Recipe{} <- recipe,
               %RecipeRevision{} = revision <-
                 Repo.get_by(RecipeRevision, recipe_id: recipe.id, number: revision_number),
               true <-
                 is_nil(revision_identity) or
                   revision_identity == {revision.id, revision.inserted_at} do
            %Brew{
              recipe_id: recipe.id,
              recipe_revision_id: revision.id,
              revision_number: revision_number,
              dose_g: revision.coffee_g
            }
            |> Brew.changeset(attrs)
            |> persist_observation(request_id, recipe.trashed_at)
          else
            nil -> {:error, :not_found}
            false -> {:error, :stale_revision}
          end
        end)
    end
  end

  def log_brew(_, _, _, _, _), do: {:error, :invalid_request}

  # The observation itself is the receipt. PostgreSQL serializes competing
  # inserts on its unique key. The next statement observes the winning row.
  defp persist_observation(changeset, request_id, trashed_at) do
    with {:ok, observation} <- Ecto.Changeset.apply_action(changeset, :insert) do
      digest = Brew.digest(observation)

      if trashed_at do
        case Repo.get_by(Brew, request_id: request_id) do
          %Brew{request_digest: ^digest} = saved -> {:ok, saved}
          %Brew{} -> {:error, :request_conflict}
          nil -> {:error, :recipe_trashed}
        end
      else
        changeset =
          Ecto.Changeset.change(changeset, request_id: request_id, request_digest: digest)

        with {:ok, _} <-
               Repo.insert(changeset,
                 on_conflict: :nothing,
                 conflict_target: [:request_id]
               ) do
          saved = Repo.get_by!(Brew, request_id: request_id)

          if saved.request_digest == digest,
            do: {:ok, saved},
            else: {:error, :request_conflict}
        end
      end
    end
  end

  @doc "Return a recipe’s observations, newest first, across all revisions."
  def list_brews(slug) when is_binary(slug) do
    if Recipes.persistence_available?() do
      case Recipes.get_recipe_by_slug(slug) do
        nil ->
          {:error, :not_found}

        recipe ->
          {:ok,
           Repo.all(
             from b in Brew,
               where: b.recipe_id == ^recipe.id,
               order_by: [desc: b.inserted_at, desc: b.id]
           )}
      end
    else
      with {:ok, _} <- Recipes.get_recipe(slug), do: {:ok, []}
    end
  end

  def list_brews(_), do: {:error, :not_found}

  @doc "Return the latest actual brew for an active recipe, without loading its full trace."
  def latest_brew(slug) when is_binary(slug) do
    if Recipes.persistence_available?() do
      Repo.one(
        from b in Brew,
          join: r in Recipe,
          on: b.recipe_id == r.id,
          where: r.slug == ^slug and is_nil(r.trashed_at),
          order_by: [desc: fragment("COALESCE(?, ?)", b.started_at, b.inserted_at), desc: b.id],
          limit: 1,
          select:
            map(b, [
              :revision_number,
              :started_at,
              :inserted_at,
              :tasting_notes,
              :rating,
              :beverage_g
            ])
      )
    end
  end

  @page_size 20
  @max_page 100_000

  @doc "Return one bounded page of observations for an exact revision, newest first."
  def list_brews_page(slug, revision, page)
      when is_binary(slug) and is_integer(revision) and revision in 1..2_147_483_647 and
             is_integer(page) and page in 1..@max_page do
    with {:ok, _} <- Recipes.get_recipe(slug, revision) do
      rows =
        if Recipes.persistence_available?() do
          Repo.all(
            from b in Brew,
              join: r in Recipe,
              on: b.recipe_id == r.id,
              where: r.slug == ^slug and b.revision_number == ^revision and is_nil(r.trashed_at),
              order_by: [desc: b.inserted_at, desc: b.id],
              offset: ^((page - 1) * @page_size),
              limit: ^(@page_size + 1)
          )
        else
          []
        end

      {:ok,
       %{
         logs: Enum.take(rows, @page_size),
         page: page,
         older?: length(rows) > @page_size and page < @max_page
       }}
    end
  end

  def list_brews_page(_, _, _), do: {:error, :invalid_request}

  def max_brew_page, do: @max_page

  @doc "Percent extracted = measured beverage grams × measured TDS percent / actual measured dose grams."
  def extraction_yield(%Brew{
        beverage_g: %Decimal{} = beverage,
        tds_percent: %Decimal{} = tds,
        actual_dose_g: %Decimal{} = dose
      }) do
    if Decimal.compare(dose, 0) == :gt,
      do: beverage |> Decimal.mult(tds) |> Decimal.div(dose),
      else: nil
  end

  def extraction_yield(%Brew{}), do: nil
end
