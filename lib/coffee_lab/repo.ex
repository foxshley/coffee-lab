defmodule CoffeeLab.Repo do
  use Ecto.Repo,
    otp_app: :coffee_lab,
    adapter: Ecto.Adapters.Postgres
end
