defmodule CoffeeLab.Repo.Migrations.AddTrashedAtToRecipes do
  use Ecto.Migration

  def change do
    alter table(:recipes) do
      add :trashed_at, :utc_datetime
    end
  end
end
