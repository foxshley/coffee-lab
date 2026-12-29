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
  def log_brew(request_id, slug, revision_number, attrs)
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
        query =
          from r in Recipe,
            join: v in RecipeRevision,
            on: v.recipe_id == r.id,
            where: r.slug == ^slug and v.number == ^revision_number,
            select: {r.id, v.id, v.coffee_g}

        case Repo.one(query) do
          nil ->
            {:error, :not_found}

          {recipe_id, version_id, dose} ->
            %Brew{
              recipe_id: recipe_id,
              recipe_revision_id: version_id,
              revision_number: revision_number,
              dose_g: dose
            }
            |> Brew.changeset(attrs)
            |> persist_observation(request_id)
        end
    end
  end

  def log_brew(_, _, _, _), do: {:error, :invalid_request}

  # The observation itself is the receipt. PostgreSQL serializes competing
  # inserts on its unique key. The next statement observes the winning row.
  defp persist_observation(changeset, request_id) do
    with {:ok, observation} <- Ecto.Changeset.apply_action(changeset, :insert) do
      digest = Brew.digest(observation)

      Repo.transact(fn ->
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
      end)
    end
  end

  @doc "Return a recipe’s observations, newest first, across all revisions."
  def list_brews(slug) when is_binary(slug) do
    if Recipes.persistence_available?() do
      case Repo.get_by(Recipe, slug: slug) do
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
              where: r.slug == ^slug and b.revision_number == ^revision,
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
