defmodule CoffeeLab.Repo.Migrations.AddBrewRequestIdentity do
  use Ecto.Migration

  def change do
    alter table(:brews) do
      add :request_id, :string, size: 128
      add :request_digest, :string, size: 64
    end

    create unique_index(:brews, [:request_id])

    # Legacy observations have neither field; new writes carry both.
    create constraint(:brews, :brew_request_identity_pair,
             check:
               "(request_id IS NULL AND request_digest IS NULL) OR (request_id IS NOT NULL AND request_digest IS NOT NULL)"
           )
  end
end
