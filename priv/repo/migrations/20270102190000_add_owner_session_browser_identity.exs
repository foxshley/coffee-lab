defmodule CoffeeLab.Repo.Migrations.AddOwnerSessionBrowserIdentity do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :browser_id, :binary
    end

    execute("UPDATE web_owner_sessions SET browser_id = token_hash", "SELECT 1")

    alter table(:web_owner_sessions) do
      # Keep the previous release compatible during rolling deployments and
      # rollback. New code supplies its own independent random identity.
      modify :browser_id, :binary,
        null: false,
        default: fragment("uuid_send(gen_random_uuid())"),
        from: :binary
    end

    create unique_index(:web_owner_sessions, [:scope, :browser_id])
  end
end
