defmodule CoffeeLab.Repo.Migrations.CreateRecipes do
  use Ecto.Migration

  def change do
    create table(:recipes) do
      add :slug, :string, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:recipes, [:slug])

    create table(:recipe_revisions) do
      add :recipe_id, references(:recipes, on_delete: :restrict), null: false
      add :number, :integer, null: false
      add :title, :string, null: false
      add :bean, :string
      add :coffee_g, :decimal, null: false
      add :water_g, :decimal, null: false
      add :temp_c, :decimal, null: false
      add :target_drawdown_min_s, :integer
      add :target_drawdown_max_s, :integer
      add :equipment, :map, null: false
      add :pours, :map, null: false

      timestamps(type: :utc_datetime, updated_at: false)
    end

    create unique_index(:recipe_revisions, [:recipe_id, :number])

    create constraint(:recipe_revisions, :positive_revision, check: "number > 0")

    create constraint(:recipe_revisions, :positive_brew_mass,
             check: "coffee_g > 0 AND water_g > 0"
           )

    create constraint(:recipe_revisions, :ordered_drawdown_range,
             check: """
             (target_drawdown_min_s IS NULL AND target_drawdown_max_s IS NULL)
             OR (target_drawdown_min_s IS NOT NULL AND target_drawdown_max_s IS NOT NULL
                 AND target_drawdown_min_s >= 0 AND target_drawdown_min_s <= target_drawdown_max_s)
             """
           )
  end
end
