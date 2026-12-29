defmodule CoffeeLab.MCP.AuthTest do
  use ExUnit.Case, async: false

  alias Anubis.Server.{Context, Frame}
  alias CoffeeLab.MCP.{Auth, Tools}

  test "unauthenticated and read-only frames cannot call write directly" do
    for auth <- [nil, %{scopes: ["recipes:read"]}] do
      frame = %Frame{context: %Context{auth: auth}}
      assert {:reply, response, ^frame} = Tools.SaveRecipe.execute(%{}, frame)
      assert response.isError
      assert inspect(response.content) =~ "insufficient_scope"
    end
  end

  test "write-only frames cannot call read directly" do
    frame = %Frame{context: %Context{auth: %{scopes: ["recipes:write"]}}}
    assert {:reply, response, ^frame} = Tools.GetRecipe.execute(%{}, frame)
    assert response.isError
    assert inspect(response.content) =~ "insufficient_scope"
  end

  test "static token mode refuses if the runtime disallows dev authentication" do
    previous_allowed = Application.get_env(:coffee_lab, :mcp_dev_token_allowed)
    previous_mode = System.get_env("COFFEE_LAB_MCP_AUTH_MODE")
    previous_token = System.get_env("COFFEE_LAB_MCP_TOKEN")

    on_exit(fn ->
      if is_nil(previous_allowed),
        do: Application.delete_env(:coffee_lab, :mcp_dev_token_allowed),
        else: Application.put_env(:coffee_lab, :mcp_dev_token_allowed, previous_allowed)

      for {key, value} <- [
            {"COFFEE_LAB_MCP_AUTH_MODE", previous_mode},
            {"COFFEE_LAB_MCP_TOKEN", previous_token}
          ] do
        if is_nil(value), do: System.delete_env(key), else: System.put_env(key, value)
      end
    end)

    Application.put_env(:coffee_lab, :mcp_dev_token_allowed, false)
    System.put_env("COFFEE_LAB_MCP_AUTH_MODE", "dev")

    System.put_env(
      "COFFEE_LAB_MCP_TOKEN",
      Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)
    )

    assert_raise RuntimeError, ~r/allowed environment/, fn -> Auth.config!() end
  end
end
