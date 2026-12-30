defmodule CoffeeLabWeb.HostedMCPTest do
  use CoffeeLabWeb.ConnCase, async: false

  alias CoffeeLab.MCP.{Auth, JWTValidator, Server}
  alias CoffeeLabWeb.OwnerAccess

  @host "coffee-lab-test.onrender.com"
  @origin "https://#{@host}"
  @resource @origin <> "/mcp"
  @issuer "https://issuer.example.invalid/"
  @owner "fixture-owner"
  @client "fixture-client"
  @mode {:cloud, @origin, @host, String.duplicate("a", 64)}

  setup do
    keys = [:web_access, :cloud_mcp_enabled]
    previous = Map.new(keys, &{&1, Application.get_env(:coffee_lab, &1)})
    Application.put_env(:coffee_lab, :web_access, @mode)
    Application.put_env(:coffee_lab, :cloud_mcp_enabled, true)

    on_exit(fn ->
      Enum.each(previous, fn
        {key, nil} -> Application.delete_env(:coffee_lab, key)
        {key, value} -> Application.put_env(:coffee_lab, key, value)
      end)
    end)

    key = JOSE.JWK.generate_key({:rsa, 2048})

    auth = [
      resource: @resource,
      authorization_servers: [@issuer],
      scopes_supported: Auth.scopes(),
      validator:
        {JWTValidator,
         [
           issuer: @issuer,
           owner: @owner,
           client_id: @client,
           keys: %{"test-key" => JOSE.JWK.to_public(key)}
         ]}
    ]

    start_supervised!({Server, transport: {:streamable_http, start: true}, authorization: auth})
    {:ok, key: key}
  end

  defp token(key, overrides \\ %{}) do
    now = System.system_time(:second)

    claims =
      Map.merge(
        %{
          "iss" => @issuer,
          "sub" => @owner,
          "aud" => @resource,
          "client_id" => @client,
          "iat" => now - 1,
          "exp" => now + 120,
          "scope" => "recipes:read",
          "jti" => "fixture-only"
        },
        overrides
      )

    {_, compact} =
      key
      |> JOSE.JWT.sign(%{"alg" => "RS256", "typ" => "at+jwt", "kid" => "test-key"}, claims)
      |> JOSE.JWS.compact()

    compact
  end

  defp request(method, path, body \\ "") do
    Plug.Test.conn(method, "http://#{@host}#{path}", body)
    |> put_req_header("x-forwarded-proto", "https")
    |> put_req_header("accept", "application/json, text/event-stream")
    |> put_req_header("content-type", "application/json")
  end

  defp gate(conn), do: OwnerAccess.call(conn, :front_door)

  test "hosted discovery and challenges use the canonical resource" do
    metadata_path = "/.well-known/oauth-protected-resource/mcp"
    assert %{status: 200, resp_body: body} = gate(request(:get, metadata_path))
    assert Jason.decode!(body)["resource"] == @resource
    assert Jason.decode!(body)["authorization_servers"] == [@issuer]

    conn = gate(request(:post, "/mcp", "{}"))
    assert conn.status == 401
    assert hd(get_resp_header(conn, "www-authenticate")) =~ @origin <> metadata_path

    assert gate(request(:get, metadata_path) |> put_req_header("origin", @origin)).status == 403
    assert gate(%{request(:get, metadata_path) | host: "spoof.invalid"}).status == 403
  end

  test "valid read tokens cannot write, and a wrong audience cannot read", %{key: key} do
    save =
      Jason.encode!(%{
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: %{name: "save_recipe", arguments: %{}}
      })

    conn =
      request(:post, "/mcp", save) |> put_req_header("authorization", "Bearer " <> token(key))

    assert gate(conn).status == 403

    for claims <- [%{"aud" => "https://wrong.invalid/mcp"}, %{"sub" => "someone-else"}] do
      conn =
        request(:post, "/mcp", save)
        |> put_req_header("authorization", "Bearer " <> token(key, claims))

      assert gate(conn).status == 401
    end
  end
end
