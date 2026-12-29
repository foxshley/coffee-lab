defmodule CoffeeLab.Repo.Migrations.CreateRecipeSaveReceipts do
  use Ecto.Migration

  def change do
    create table(:recipe_save_receipts, primary_key: false) do
      add :request_id, :string, primary_key: true, size: 128
      add :digest, :binary, null: false
      add :recipe_revision_id, references(:recipe_revisions, on_delete: :restrict)
      timestamps(type: :utc_datetime, updated_at: false)
    end
  end
end
