defmodule CoffeeLab.Repo.Migrations.AddOwnerSessionGenerations do
  use Ecto.Migration

  def change do
    create table(:web_owner_session_generations, primary_key: false) do
      add :scope, :binary, primary_key: true
      add :value, :bigint, null: false
    end
  end
end
