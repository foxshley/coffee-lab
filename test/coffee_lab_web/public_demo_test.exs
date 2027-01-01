defmodule CoffeeLabWeb.PublicDemoTest do
  use CoffeeLabWeb.ConnCase, async: false

  import Phoenix.LiveViewTest

  alias CoffeeLab.{Brews, Catalog, Recipes}
  alias CoffeeLabWeb.{Endpoint, OwnerAccess}

  @host "device.example-test.ts.net"
  @origin "https://device.example-test.ts.net:8443"
  @mode {:demo, @origin, @host, 8443}
  @owner_mode {:owner_proxy, "https://device.example-test.ts.net", @host, "owner@example.invalid"}

  setup do
    keys = [:web_access, :public_demo, :start_repo, :local_mcp_enabled]
    previous = Map.new(keys, &{&1, Application.fetch_env(:coffee_lab, &1)})
    Application.put_env(:coffee_lab, :web_access, @mode)
    Application.put_env(:coffee_lab, :public_demo, true)
    Application.put_env(:coffee_lab, :start_repo, false)
    Application.put_env(:coffee_lab, :local_mcp_enabled, false)

    on_exit(fn ->
      Enum.each(previous, fn
        {key, {:ok, value}} -> Application.put_env(:coffee_lab, key, value)
        {key, :error} -> Application.delete_env(:coffee_lab, key)
      end)
    end)
  end

  defp request(path) do
    Plug.Test.conn(:get, "http://#{@host}:8443#{path}")
    |> put_req_header("x-forwarded-proto", "https")
  end

  defp gate(conn), do: OwnerAccess.call(conn, :front_door)

  test "anonymous demo can access synthetic recipe only; no private fixture or raw source" do
    for path <- [
          "/brew",
          "/recipes",
          "/recipes/public-pour-over",
          "/timer",
          "/timer/public-pour-over/1",
          "/api/recipes/baseline",
          "/catalog"
        ] do
      conn = gate(request(path))
      assert conn.status == 200
      refute conn.resp_body =~ "Sweet &amp; Silky"
      refute conn.resp_body =~ "Sweet & Silky"
      refute conn.resp_body =~ "sweet-and-silky"
    end

    conn = gate(request("/api/recipes/baseline"))
    recipe = Jason.decode!(conn.resp_body)
    assert recipe["recipe_slug"] == "public-pour-over"
    assert recipe["title"] == "Everyday V60"
    assert recipe["coffee_g"] == 12
    assert Recipes.baseline() == recipe
    assert Recipes.list_recipes(query: "sweet") == []
    assert Recipes.get_recipe("sweet-and-silky-ud71") == {:error, :not_found}
    assert Recipes.history("sweet-and-silky-ud71") == {:error, :not_found}
    assert Brews.list_brews("sweet-and-silky-ud71") == {:error, :not_found}
    assert gate(request("/brew/sweet-and-silky-ud71/1")).status in [302, 303]
    assert gate(request("/timer/sweet-and-silky-ud71/1")).status in [302, 303]
    assert gate(request("/priv/recipes/ud71_v1.json")).status == 404
    assert gate(request("/recipes/ud71_v1.json")).status in [302, 303, 404]
  end

  test "public demo has no owner account route or menu actions" do
    account = gate(request("/account"))
    assert account.status in [302, 303]
    assert get_resp_header(account, "location") == ["/brew"]
    page = gate(request("/recipes"))
    assert page.status == 200
    refute page.resp_body =~ ~s(href="/account")
    refute page.resp_body =~ ~s(action="/auth/logout")
    assert page.resp_body =~ ~s(href="/legal/about.html")
    refute page.resp_body =~ ~s(href="/legal/index.html")
  end

  test "demo never accesses persistence even with an incorrect repository availability flag" do
    Application.put_env(:coffee_lab, :start_repo, true)
    refute Recipes.persistence_available?()
    assert Catalog.list_beans() == []
    assert Catalog.list_equipment() == []
    assert Catalog.create_bean(%{"name" => "not saved"}) == {:error, :database_unavailable}

    assert Recipes.save_recipe("public-attempt", Recipes.baseline(), 0) ==
             {:error, :database_unavailable}

    assert Brews.log_brew("public-pour-over", 1, %{"elapsed_seconds" => 10}) ==
             {:error, :database_unavailable}
  end

  test "public demo cannot masquerade as owner and rejects wrong port, identity or origin" do
    conn = request("/brew")
    assert gate(conn).status == 200

    assert gate(put_req_header(conn, "tailscale-user-login", "owner@example.invalid")).status ==
             403

    assert gate(%{conn | port: 443}).status == 403
    assert gate(%{conn | remote_ip: {192, 168, 1, 10}}).status == 403
    assert gate(put_req_header(conn, "origin", "https://attacker.invalid")).status == 403
    assert gate(delete_req_header(conn, "x-forwarded-proto")).status == 403
    assert OwnerAccess.authorize_request(conn, @owner_mode).halted
    token = OwnerAccess.issue_marker(@mode)
    assert OwnerAccess.valid_marker?(token, @mode)
    refute OwnerAccess.valid_marker?(token, @owner_mode)
    refute OwnerAccess.valid_marker?(OwnerAccess.issue_marker(@owner_mode), @mode)
    assert Keyword.fetch!(Endpoint.session_options(), :key) == "_coffee_lab_demo_key"

    assert [cookie | _] = get_resp_header(gate(conn), "set-cookie")
    assert cookie =~ "_coffee_lab_demo_key="
    refute cookie =~ "_coffee_lab_key="
  end

  test "actual local listener accepts anonymous synthetic demo, not owner identity" do
    pid =
      start_supervised!({Bandit, plug: {OwnerAccess, :front_door}, ip: {127, 0, 0, 1}, port: 0})

    assert {:ok, {{127, 0, 0, 1}, port}} = ThousandIsland.listener_info(pid)

    request = fn headers ->
      {:ok, socket} = :gen_tcp.connect({127, 0, 0, 1}, port, [:binary, active: false])

      :ok =
        :gen_tcp.send(
          socket,
          "GET /api/recipes/baseline HTTP/1.1\r\nHost: #{@host}:8443\r\nX-Forwarded-Proto: https\r\nConnection: close\r\n" <>
            headers <> "\r\n"
        )

      {:ok, response} = :gen_tcp.recv(socket, 0, 1000)
      :gen_tcp.close(socket)
      response
    end

    assert request.("") =~ "HTTP/1.1 200"
    assert request.("Tailscale-User-Login: owner@example.invalid\r\n") =~ "HTTP/1.1 403"
  end

  test "connected demo LiveView is read-only and never paints owner recipe" do
    conn = gate(request("/brew"))
    assert {:ok, view, html} = live(conn)
    assert html =~ "Everyday V60"
    assert has_element?(view, "#brew-phase", "Everyday V60")
    # The client owns the editor. SSR publishes only a read-only baseline,
    # and the server still rejects forged save events independently of the UI.
    assert has_element?(view, "#brew-studio[data-can-save=false]")
    refute has_element?(view, "#brew-save-new")
    refute has_element?(view, "#brew-new-slug")
    refute html =~ "Public Pour-over"
    refute html =~ "sweet-and-silky"

    assert render_hook(view, "save_recipe", %{
             "request_id" => "unauthorized",
             "recipe" => Recipes.baseline(),
             "expected_revision" => 0
           }) =~ "data-can-save=\"false\""

    assert Recipes.list_recipes() == [Recipes.baseline()]
  end

  test "the demo library exposes only the public revision and no observation history" do
    conn = gate(request("/recipes/public-pour-over?revision=2&compare=1"))
    assert {:ok, view, _html} = live(conn)
    assert has_element?(view, "#revision-1 h2", "Everyday V60")
    assert has_element?(view, "#revision-notice", "Showing the latest revision")
    refute has_element?(view, "#revision-picker")
    refute has_element?(view, "#revision-differences")
    refute has_element?(view, "#recipe-brew-logs")
  end
end
