defmodule CoffeeLab.Recipes.SaveReceipt do
  @moduledoc false
  use Ecto.Schema

  @primary_key {:request_id, :string, autogenerate: false}
  schema "recipe_save_receipts" do
    field :digest, :binary
    belongs_to :recipe_revision, CoffeeLab.Recipes.RecipeRevision
    timestamps(type: :utc_datetime, updated_at: false)
  end
end
