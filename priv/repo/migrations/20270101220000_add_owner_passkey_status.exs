defmodule CoffeeLab.Repo.Migrations.AddOwnerPasskeyStatus do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :passkey_count, :integer
      add :passkey_checked_at, :utc_datetime
      add :passkey_check_hash, :binary
      add :passkey_check_claimed, :boolean, null: false, default: false
    end
  end
end
