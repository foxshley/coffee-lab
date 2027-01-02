defmodule CoffeeLab.Repo.Migrations.AddOwnerAccountSummary do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :recovery_email_verified, :boolean
      add :passkey_summaries, {:array, :map}
    end
  end
end
