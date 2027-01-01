defmodule CoffeeLab.Repo.Migrations.AddOwnerSecurityActions do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :reset_authorized_until, :utc_datetime
    end

    create index(:web_owner_sessions, [:scope])

    create table(:web_owner_reset_limits, primary_key: false) do
      add :owner_hash, :binary, primary_key: true
      add :next_allowed_at, :utc_datetime, null: false
    end
  end
end
