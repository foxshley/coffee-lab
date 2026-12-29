defmodule CoffeeLab.Repo.Migrations.CreateCatalogAndBrews do
  use Ecto.Migration

  def change do
    create table(:catalog_beans) do
      add :name, :string, null: false
      add :roaster, :string
      add :origin, :string
      add :process, :string
      add :roast, :string
      timestamps(type: :utc_datetime)
    end

    create table(:catalog_equipment) do
      add :kind, :string, null: false
      add :model, :string, null: false
      add :setting_unit, :string
      timestamps(type: :utc_datetime)
    end

    create unique_index(:catalog_equipment, [:kind, :model])

    create constraint(:catalog_equipment, :valid_equipment_kind,
             check: "kind IN ('grinder','dripper','filter')"
           )

    create table(:brews) do
      add :recipe_id, references(:recipes, on_delete: :restrict), null: false
      add :recipe_revision_id, references(:recipe_revisions, on_delete: :restrict), null: false
      add :revision_number, :integer, null: false
      add :dose_g, :decimal, null: false
      add :started_at, :utc_datetime
      add :elapsed_seconds, :integer
      add :beverage_g, :decimal
      add :tds_percent, :decimal
      add :tasting_notes, :text
      add :rating, :integer
      timestamps(type: :utc_datetime, updated_at: false)
    end

    create index(:brews, [:recipe_id, :inserted_at])
    create index(:brews, [:recipe_revision_id])
    create constraint(:brews, :valid_brew_dose, check: "dose_g > 0 AND revision_number > 0")

    create constraint(:brews, :valid_brew_measurements,
             check:
               "(elapsed_seconds IS NULL OR elapsed_seconds > 0) AND (beverage_g IS NULL OR beverage_g > 0) AND (tds_percent IS NULL OR tds_percent BETWEEN 0 AND 100) AND (rating IS NULL OR rating BETWEEN 1 AND 5)"
           )
  end
end
