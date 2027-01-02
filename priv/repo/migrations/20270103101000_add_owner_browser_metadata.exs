defmodule CoffeeLab.Repo.Migrations.AddOwnerBrowserMetadata do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :browser, :string
      add :operating_system, :string
      add :started_at, :utc_datetime
      add :last_active_at, :utc_datetime
    end
  end
end
