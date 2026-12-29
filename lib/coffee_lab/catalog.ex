defmodule CoffeeLab.Catalog do
  @moduledoc "Reusable catalog presets. Selecting one copies facts into a recipe revision."
  import Ecto.Query
  alias CoffeeLab.{Repo, Recipes}
  alias CoffeeLab.Catalog.{Bean, Equipment}

  def list_beans do
    if Recipes.persistence_available?(),
      do: Repo.all(from b in Bean, order_by: [asc: b.name, asc: b.id]),
      else: []
  end

  def list_equipment(kind \\ nil) do
    if Recipes.persistence_available?() do
      query = from e in Equipment, order_by: [asc: e.kind, asc: e.model, asc: e.id]
      query = if is_nil(kind), do: query, else: from(e in query, where: e.kind == ^kind)
      Repo.all(query)
    else
      []
    end
  rescue
    Ecto.Query.CastError -> []
  end

  def create_bean(attrs) when is_map(attrs) do
    if Recipes.persistence_available?(),
      do: Repo.insert(Bean.changeset(%Bean{}, attrs)),
      else: {:error, :database_unavailable}
  end

  def create_equipment(attrs) when is_map(attrs) do
    if Recipes.persistence_available?(),
      do: Repo.insert(Equipment.changeset(%Equipment{}, attrs)),
      else: {:error, :database_unavailable}
  end
end
