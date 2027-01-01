defmodule CoffeeLab.Repo.Migrations.CreateWebOwnerSessions do
  use Ecto.Migration

  def change do
    create table(:web_owner_sessions, primary_key: false) do
      add :token_hash, :binary, primary_key: true
      add :scope, :binary, null: false
      add :expires_at, :utc_datetime, null: false
    end

    create index(:web_owner_sessions, [:expires_at])
  end
end
