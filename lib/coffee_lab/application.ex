defmodule CoffeeLab.Application do
  # See https://elixir.hexdocs.pm/Application.html
  # for more information on OTP Applications
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    validate_lan_preview!()
    validate_public_demo!()

    children =
      repo_children() ++
        [
          CoffeeLabWeb.Telemetry,
          {DNSCluster, query: Application.get_env(:coffee_lab, :dns_cluster_query) || :ignore},
          {Phoenix.PubSub, name: CoffeeLab.PubSub},
          # Start a worker by calling: CoffeeLab.Worker.start_link(arg)
          # {CoffeeLab.Worker, arg},
          # Start to serve requests, typically the last entry
          CoffeeLabWeb.Endpoint
        ] ++ CoffeeLab.MCP.Listener.children() ++ CoffeeLabWeb.OwnerAccess.children()

    # See https://elixir.hexdocs.pm/Supervisor.html
    # for other strategies and supported options
    opts = [strategy: :one_for_one, name: CoffeeLab.Supervisor]
    Supervisor.start_link(children, opts)
  end

  # Refuse a precompiled/misconfigured development build rather than exposing diagnostics on LAN.
  defp validate_lan_preview! do
    if System.get_env("COFFEE_LAB_LAN_IP") do
      endpoint = Application.fetch_env!(:coffee_lab, CoffeeLabWeb.Endpoint)

      unless Application.get_env(:coffee_lab, :start_repo, true) == false and
               Application.get_env(:coffee_lab, :local_mcp_enabled, false) == false and
               not CoffeeLab.MCP.Listener.cloud_enabled?() and
               Application.get_env(:coffee_lab, :dev_routes) == false and
               endpoint[:code_reloader] == false and endpoint[:debug_errors] == false do
        raise "Unsafe LAN preview configuration; use the documented fixture-only Mix command"
      end
    end
  end

  defp validate_public_demo! do
    if Application.get_env(:coffee_lab, :public_demo, false) or
         match?({:demo, _, _, _}, CoffeeLabWeb.OwnerAccess.mode()) do
      endpoint = Application.fetch_env!(:coffee_lab, CoffeeLabWeb.Endpoint)

      unless Application.get_env(:coffee_lab, :public_demo, false) and
               match?({:demo, _, _, _}, CoffeeLabWeb.OwnerAccess.mode()) and
               Application.get_env(:coffee_lab, :start_repo, true) == false and
               Application.get_env(:coffee_lab, :local_mcp_enabled, false) == false and
               not CoffeeLab.MCP.Listener.cloud_enabled?() and
               Application.get_env(:coffee_lab, :mcp_dev_token_allowed, false) == false and
               is_nil(Application.get_env(:coffee_lab, :dns_cluster_query)) and
               Application.get_env(:coffee_lab, :dev_routes, false) == false and
               endpoint[:server] == false and not Node.alive?() do
        raise "Unsafe public demo configuration; use a separate non-distributed release without private services"
      end
    end
  end

  defp repo_children do
    if Application.get_env(:coffee_lab, :start_repo, true), do: [CoffeeLab.Repo], else: []
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  @impl true
  def config_change(changed, _new, removed) do
    CoffeeLabWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
