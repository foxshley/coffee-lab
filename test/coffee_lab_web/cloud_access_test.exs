defmodule CoffeeLabWeb.CloudAccessTest do
  use CoffeeLabWeb.ConnCase, async: false

  import Phoenix.LiveViewTest
  alias CoffeeLabWeb.OwnerAccess

  @host "coffee-lab-example.onrender.com"
  @origin "https://#{@host}"
  @password String.duplicate("a", 64)
  @digest :crypto.hash(:sha256, @password) |> Base.encode16(case: :lower)
  @mode {:cloud, @origin, @host, @digest}

  setup do
    previous = Application.get_env(:coffee_lab, :web_access)
    Application.put_env(:coffee_lab, :web_access, @mode)

    on_exit(fn ->
      if previous,
        do: Application.put_env(:coffee_lab, :web_access, previous),
        else: Application.delete_env(:coffee_lab, :web_access)
    end)
  end

  defp request(path) do
    Plug.Test.conn(:get, "http://#{@host}#{path}")
    |> put_req_header("x-forwarded-proto", "https")
  end

  defp login(conn, password \\ @password) do
    put_req_header(conn, "authorization", Plug.BasicAuth.encode_basic_auth("owner", password))
  end

  defp gate(conn), do: OwnerAccess.call(conn, :front_door)

  test "unauthenticated requests cannot access pages, API, or assets" do
    for path <- ["/", "/brew", "/recipes", "/catalog", "/api/recipes/baseline", "/assets/app.js"] do
      assert gate(request(path)).status == 401
      assert gate(login(request(path), "wrong")).status == 401
      assert gate(request(path) |> put_req_header("tailscale-user-login", "owner")).status == 401
    end

    assert gate(request("/_health")).status == 200
  end

  test "hosted MCP transport has no header-based identity bypass" do
    previous = Application.get_env(:coffee_lab, :cloud_mcp_enabled)

    on_exit(fn ->
      if is_nil(previous),
        do: Application.delete_env(:coffee_lab, :cloud_mcp_enabled),
        else: Application.put_env(:coffee_lab, :cloud_mcp_enabled, previous)
    end)

    Application.put_env(:coffee_lab, :cloud_mcp_enabled, false)
    assert gate(request("/mcp")).status == 401
    refute CoffeeLab.MCP.Router.trusted_transport?(request("/mcp"))

    Application.put_env(:coffee_lab, :cloud_mcp_enabled, true)
    assert CoffeeLab.MCP.Router.trusted_transport?(request("/mcp"))

    refute CoffeeLab.MCP.Router.trusted_transport?(
             delete_req_header(request("/mcp"), "x-forwarded-proto")
           )

    refute CoffeeLab.MCP.Router.trusted_transport?(%{request("/mcp") | host: "attacker.invalid"})

    assert CoffeeLab.MCP.Auth.transport_metadata_url() ==
             @origin <> "/.well-known/oauth-protected-resource/mcp"
  end

  test "canonical origin and HTTPS are mandatory, even for correct credentials" do
    conn = request("/brew") |> login()
    assert gate(delete_req_header(conn, "x-forwarded-proto")).status == 403
    assert gate(%{conn | host: "attacker.invalid"}).status == 403
    assert gate(put_req_header(conn, "origin", "https://attacker.invalid")).status == 403

    conn = conn |> put_req_header("upgrade", "websocket")
    assert gate(conn).status == 403
  end

  test "owner sign-in issues secure cookies and mounts the private LiveView" do
    conn = gate(request("/brew") |> login())
    assert conn.status == 200
    assert get_req_header(conn, "authorization") == []
    assert get_resp_header(conn, "strict-transport-security") == ["max-age=31536000"]

    assert Enum.any?(get_resp_header(conn, "set-cookie"), fn cookie ->
             cookie =~ "__Host-coffee_lab_cloud=" and cookie =~ "secure" and cookie =~ "HttpOnly"
           end)

    assert {:ok, _view, html} = live(conn)
    assert html =~ "Brew Studio"
  end

  test "legacy Basic mode does not expose OIDC account functions" do
    assert gate(request("/account")).status == 401
    account = gate(login(request("/account")))
    assert account.status in [302, 303]
    assert get_resp_header(account, "location") == ["/brew"]
  end

  test "the owner cookie authenticates reconnects but forged and rotated cookies fail" do
    token = OwnerAccess.issue_marker(@mode)
    conn = request("/live/websocket") |> put_req_header("origin", @origin)
    conn = put_req_header(conn, "upgrade", "websocket")
    conn = put_req_header(conn, "cookie", "__Host-coffee_lab_cloud=#{token}")
    refute OwnerAccess.authorize_request(conn, @mode).halted

    invalid = put_req_header(conn, "cookie", "__Host-coffee_lab_cloud=#{token}bad")
    assert OwnerAccess.authorize_request(invalid, @mode).status == 401

    assert OwnerAccess.authorize_request(
             conn,
             {:cloud, @origin, @host, String.duplicate("0", 64)}
           ).status == 401
  end
end
