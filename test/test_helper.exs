if Application.get_env(:coffee_lab, :start_repo, true) do
  ExUnit.start()
  Ecto.Adapters.SQL.Sandbox.mode(CoffeeLab.Repo, :manual)
else
  ExUnit.start(exclude: [:database])
end
