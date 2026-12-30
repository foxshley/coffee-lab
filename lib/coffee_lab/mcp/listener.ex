defmodule CoffeeLab.MCP.Listener do
  @moduledoc "Starts the opted-in MCP server and, for local mode, its loopback listener."

  def cloud_enabled?, do: Application.get_env(:coffee_lab, :cloud_mcp_enabled, false)

  def children do
    cond do
      cloud_enabled?() ->
        [server_child()]

      Application.get_env(:coffee_lab, :local_mcp_enabled, false) ->
        port = String.to_integer(System.get_env("COFFEE_LAB_MCP_PORT", "4317"))

        [
          server_child(),
          Supervisor.child_spec(
            {Bandit, plug: CoffeeLab.MCP.Router, ip: {127, 0, 0, 1}, port: port},
            id: CoffeeLab.MCP.Bandit
          )
        ]

      true ->
        []
    end
  end

  defp server_child do
    {CoffeeLab.MCP.Server,
     transport: {:streamable_http, start: true}, authorization: CoffeeLab.MCP.Auth.config!()}
  end

  def valid_token?(token), do: is_binary(token) and Regex.match?(~r/\A[0-9a-f]{64}\z/, token)
end
