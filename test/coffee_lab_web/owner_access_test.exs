defmodule CoffeeLabWeb.OwnerAccessTest do
  use CoffeeLabWeb.ConnCase, async: false

  import Phoenix.LiveViewTest

  alias CoffeeLabWeb.{Endpoint, OwnerAccess}
  @origin "https://device.example-test.ts.net"
  @host "device.example-test.ts.net"
  @login "owner@example.invalid"
  @mode {:owner_proxy, @origin, @host, @login}

  setup do
    previous = Application.get_env(:coffee_lab, :web_access)
    Application.put_env(:coffee_lab, :web_access, @mode)

    on_exit(fn ->
      if previous,
        do: Application.put_env(:coffee_lab, :web_access, previous),
        else: Application.delete_env(:coffee_lab, :web_access)
    end)

    :ok
  end

  defp request(path, opts \\ []) do
    conn = Plug.Test.conn(:get, "http://#{@host}#{path}")

    %{
      conn
      | req_headers:
          [
            {"tailscale-user-login", @login},
            {"x-forwarded-proto", "https"}
          ] ++ opts
    }
  end

  defp gate(conn), do: OwnerAccess.call(conn, :front_door)

  test "only owner HTTP requests can read the API and browser data" do
    for path <- ["/", "/brew", "/recipes", "/catalog", "/api/recipes/baseline"] do
      conn = request(path)
      authorized = gate(conn)

      if path == "/" do
        assert authorized.status == 302
        assert get_resp_header(authorized, "location") == ["/brew"]
      else
        assert authorized.status == 200
      end

      assert gate(delete_req_header(conn, "tailscale-user-login")).status == 403

      assert gate(put_req_header(conn, "tailscale-user-login", "stranger@example.invalid")).status ==
               403

      assert gate(%{conn | remote_ip: {100, 64, 1, 2}}).status == 403
      assert gate(%{conn | host: "localhost"}).status == 403
      assert gate(put_req_header(conn, "x-forwarded-proto", "http")).status == 403
      assert gate(put_req_header(conn, "origin", "https://attacker.invalid")).status == 403

      assert gate(%{conn | req_headers: [{"tailscale-user-login", @login} | conn.req_headers]}).status ==
               403
    end
  end

  test "WebSocket upgrades require an exact origin, owner, loopback peer and one HTTPS assertion" do
    conn = request("/live/websocket", [{"upgrade", "websocket"}, {"origin", @origin}])
    refute OwnerAccess.authorize_request(conn, @mode).halted
    assert gate(delete_req_header(conn, "origin")).status == 403
    assert gate(delete_req_header(conn, "tailscale-user-login")).status == 403

    assert gate(%{conn | req_headers: [{"x-forwarded-proto", "https"} | conn.req_headers]}).status ==
             403

    assert gate(%{conn | req_headers: [{"origin", @origin} | conn.req_headers]}).status == 403
  end

  test "a disposable loopback Bandit listener gates HTTP and upgrade requests before Phoenix" do
    pid =
      start_supervised!({Bandit, plug: {OwnerAccess, :front_door}, ip: {127, 0, 0, 1}, port: 0})

    assert {:ok, {{127, 0, 0, 1}, port}} = ThousandIsland.listener_info(pid)

    request = fn path, headers ->
      {:ok, socket} = :gen_tcp.connect({127, 0, 0, 1}, port, [:binary, active: false])

      message =
        "GET #{path} HTTP/1.1\r\nHost: #{@host}\r\nConnection: close\r\n" <>
          headers <> "\r\n"

      :ok = :gen_tcp.send(socket, message)
      {:ok, response} = :gen_tcp.recv(socket, 0, 1000)
      :gen_tcp.close(socket)
      response
    end

    assert request.("/api/recipes/baseline", "") =~ "HTTP/1.1 403"

    assert request.(
             "/api/recipes/baseline",
             "Tailscale-User-Login: #{@login}\r\nX-Forwarded-Proto: https\r\n"
           ) =~ "HTTP/1.1 200"

    assert request.("/live/websocket", "Upgrade: websocket\r\nOrigin: #{@origin}\r\n") =~
             "HTTP/1.1 403"
  end

  test "HTTP owner login produces Secure, HttpOnly session cookie and HSTS" do
    conn = gate(request("/brew"))
    assert conn.status == 200
    assert get_resp_header(conn, "strict-transport-security") == ["max-age=31536000"]
    assert [cookie | _] = get_resp_header(conn, "set-cookie")
    assert cookie =~ "secure"
    assert cookie =~ "HttpOnly"
  end

  test "a direct Phoenix endpoint request cannot bypass front door" do
    conn = Endpoint.call(request("/recipes"), Endpoint.init([]))
    assert conn.status == 403
  end

  test "authenticated owner can mount a LiveView; wrong identity is denied at HTTP gate" do
    conn = gate(request("/brew"))
    assert {:ok, _view, html} = live(conn)
    assert html =~ "Brew Studio"

    conn = request("/brew") |> delete_req_header("tailscale-user-login")
    assert gate(conn).status == 403
  end

  test "a connected LiveView cannot mutate state after owner scope changes" do
    conn = gate(request("/brew"))
    assert {:ok, view, _html} = live(conn)

    Application.put_env(
      :coffee_lab,
      :web_access,
      {:owner_proxy, @origin, @host, "other@example.invalid"}
    )

    assert {:error, {:redirect, %{to: "/"}}} =
             render_hook(view, "save_recipe", %{
               "request_id" => "denied",
               "recipe" => %{},
               "expected_revision" => 0
             })
  end

  test "marker is bound to owner and origin, tamper resistant and time bounded" do
    token = OwnerAccess.issue_marker(@mode)
    assert OwnerAccess.valid_marker?(token, @mode)
    refute OwnerAccess.valid_marker?(token <> "tampered", @mode)

    refute OwnerAccess.valid_marker?(
             token,
             {:owner_proxy, @origin, @host, "other@example.invalid"}
           )

    refute OwnerAccess.valid_marker?(nil, @mode)

    data = :crypto.hash(:sha256, :erlang.term_to_binary({@origin, @login}))

    old =
      Phoenix.Token.sign(Endpoint, "coffee-lab:web-owner:v1", data,
        signed_at: System.system_time(:second) - 9 * 60 * 60
      )

    refute OwnerAccess.valid_marker?(old, @mode)

    assert {:halt, _} =
             OwnerAccess.on_mount(
               :ensure_owner,
               %{},
               %{"coffee_lab_owner" => old},
               %Phoenix.LiveView.Socket{endpoint: Endpoint}
             )
  end

  test "local direct release rejects forwarding or spoofed identity, accepts direct loopback" do
    conn = Plug.Test.conn(:get, "http://127.0.0.1:4000/")
    refute OwnerAccess.authorize_request(conn, :local).halted

    assert OwnerAccess.authorize_request(
             put_req_header(conn, "x-forwarded-proto", "https"),
             :local
           ).halted

    assert OwnerAccess.authorize_request(%{conn | host: @host}, :local).halted
    assert OwnerAccess.authorize_request(%{conn | remote_ip: {192, 168, 1, 10}}, :local).halted
  end
end
