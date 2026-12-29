defmodule CoffeeLab.MCP.Local do
  @moduledoc "Explicitly opted-in, loopback-only MCP listener."

  def children do
    if Application.get_env(:coffee_lab, :local_mcp_enabled, false) do
      auth = CoffeeLab.MCP.Auth.config!()
      port = String.to_integer(System.get_env("COFFEE_LAB_MCP_PORT", "4317"))

      [
        {CoffeeLab.MCP.Server, transport: {:streamable_http, start: true}, authorization: auth},
        Supervisor.child_spec(
          {Bandit, plug: CoffeeLab.MCP.Router, ip: {127, 0, 0, 1}, port: port},
          id: CoffeeLab.MCP.Bandit
        )
      ]
    else
      []
    end
  end

  def valid_token?(token), do: is_binary(token) and Regex.match?(~r/\A[0-9a-f]{64}\z/, token)
end
