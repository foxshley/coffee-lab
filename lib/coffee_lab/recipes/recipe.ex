defmodule CoffeeLab.Recipes.Recipe do
  @moduledoc "A stable recipe identity. Changes to the brew belong in a new revision."

  use Ecto.Schema
  import Ecto.Changeset

  alias CoffeeLab.Recipes.RecipeRevision

  schema "recipes" do
    field :slug, :string
    field :trashed_at, :utc_datetime
    has_many :revisions, RecipeRevision

    timestamps(type: :utc_datetime)
  end

  def changeset(recipe, attrs) do
    recipe
    |> cast(attrs, [:slug])
    |> validate_required([:slug])
    |> validate_length(:slug, max: 80)
    |> validate_format(:slug, ~r/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/)
    |> unique_constraint(:slug)
  end
end
