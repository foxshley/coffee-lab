defmodule CoffeeLab.Repo.Migrations.AddSimulationSnapshotToRecipeRevisions do
  use Ecto.Migration

  def change do
    alter table(:recipe_revisions) do
      add :simulation_snapshot, :map
    end
  end
end
