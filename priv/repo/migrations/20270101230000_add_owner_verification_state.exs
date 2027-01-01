defmodule CoffeeLab.Repo.Migrations.AddOwnerVerificationState do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :verification_hash, :binary
      add :verification_claimed, :boolean, default: false, null: false
    end
  end
end
