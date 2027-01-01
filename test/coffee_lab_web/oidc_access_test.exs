defmodule CoffeeLabWeb.OIDCAccessTest do
  use CoffeeLabWeb.ConnCase, async: false

  import Ecto.Query
  import Phoenix.LiveViewTest

  alias Assent.HTTPAdapter.HTTPResponse
  alias CoffeeLab.Repo
  alias CoffeeLab.WebAuth.OwnerSessions
  alias CoffeeLabWeb.OwnerAccess

  @host "coffee-lab-example.onrender.com"
  @origin "https://#{@host}"
  @issuer "https://auth.example.invalid/"
  @owner_sub "auth0|test-owner"
  @client_id "fixture-web-client-123456"
  @legacy_digest String.duplicate("a", 64)
  @auth %{
    method: :oidc,
    issuer: @issuer,
    client_id: @client_id,
    client_secret: String.duplicate("s", 64),
    owner_sub: @owner_sub,
    recovery_digest: @legacy_digest
  }
  @mode {:cloud, @origin, @host, @auth}
  @legacy {:cloud, @origin, @host, @legacy_digest}
  @cookie "__Host-coffee_lab_oidc"
  @flow "__Host-coffee_lab_oidc_flow"

  defmodule Provider do
    @behaviour Assent.HTTPAdapter

    def request(:post, "https://auth.example.invalid/oauth/token", body, _headers, _opts) do
      params = URI.decode_query(body)
      Process.put(:exchanged, params)

      if Process.get(:code_used, false) do
        {:ok,
         %HTTPResponse{
           status: 400,
           headers: [{"content-type", "application/json"}],
           body: ~s({"error":"invalid_grant"})
         }}
      else
        Process.put(:code_used, true)

        json(%{
          "access_token" => "unused-test-token",
          "token_type" => "Bearer",
          "id_token" => Process.get(:id_token)
        })
      end
    end

    def request(:get, "https://auth.example.invalid/.well-known/jwks.json", nil, _, _) do
      json(%{"keys" => [Process.get(:public_key)]})
    end

    def request(_, _, _, _, _), do: {:error, :unexpected_endpoint}

    defp json(body) do
      {:ok,
       %HTTPResponse{
         status: 200,
         headers: [{"content-type", "application/json"}],
         body: Jason.encode!(body)
       }}
    end
  end

  setup_all do
    key = JOSE.JWK.generate_key({:rsa, 2048})
    {_, public} = key |> JOSE.JWK.to_public() |> JOSE.JWK.to_map()

    %{key: key, public: Map.put(public, "kid", "fixture")}
  end

  setup %{public: public} do
    keys = [:web_access, :web_oidc_http_adapter, :cloud_mcp_enabled]
    previous = Map.new(keys, &{&1, Application.get_env(:coffee_lab, &1)})
    Application.put_env(:coffee_lab, :web_access, @mode)
    Application.put_env(:coffee_lab, :web_oidc_http_adapter, Provider)
    Application.put_env(:coffee_lab, :cloud_mcp_enabled, false)
    Process.put(:public_key, public)

    on_exit(fn ->
      for {key, value} <- previous do
        if is_nil(value),
          do: Application.delete_env(:coffee_lab, key),
          else: Application.put_env(:coffee_lab, key, value)
      end
    end)

    :ok
  end

  defp request(path, method \\ :get) do
    Plug.Test.conn(method, "http://#{@host}#{path}")
    |> put_req_header("x-forwarded-proto", "https")
  end

  defp gate(conn), do: OwnerAccess.call(conn, :front_door)

  defp start(path \\ "/recipes") do
    conn = gate(request(path))
    assert conn.status == 303
    [redirect] = get_resp_header(conn, "location")
    uri = URI.parse(redirect)
    assert uri.host == "auth.example.invalid"
    assert uri.path == "/authorize"

    {conn, URI.decode_query(uri.query)}
  end

  defp install_token(key, params, changes \\ %{}) do
    now = System.system_time(:second)

    claims =
      Map.merge(
        %{
          "iss" => @issuer,
          "aud" => @client_id,
          "sub" => @owner_sub,
          "iat" => now,
          "exp" => now + 300,
          "nonce" => params["nonce"]
        },
        changes
      )

    {_, token} =
      key
      |> JOSE.JWT.sign(%{"alg" => "RS256", "kid" => "fixture"}, claims)
      |> JOSE.JWS.compact()

    Process.put(:id_token, token)
    Process.put(:code_used, false)
  end

  defp callback(start, state, extra \\ "") do
    request("/auth/callback?code=test-code&state=#{URI.encode_www_form(state)}#{extra}")
    |> Plug.Test.recycle_cookies(start)
    |> gate()
  end

  test "login starts with state, nonce, S256 PKCE and an encrypted, short-lived Lax cookie" do
    {conn, params} = start()
    assert params["response_type"] == "code"
    assert params["client_id"] == @client_id
    assert params["redirect_uri"] == @origin <> "/auth/callback"
    assert params["scope"] == "openid"
    assert params["prompt"] == "login"
    assert params["code_challenge_method"] == "S256"
    assert byte_size(params["state"]) >= 32
    assert byte_size(params["nonce"]) >= 20
    assert byte_size(params["code_challenge"]) == 43

    assert Enum.any?(get_resp_header(conn, "set-cookie"), fn cookie ->
             cookie =~ @flow and cookie =~ "HttpOnly" and cookie =~ "secure" and
               cookie =~ "SameSite=Lax"
           end)
  end

  test "unauthenticated API/assets/sockets and legacy Basic or bearer credentials never bypass OIDC" do
    for path <- ["/api/recipes/baseline", "/assets/js/app.js", "/mcp", "/live/websocket"] do
      assert gate(request(path)).status == 401
    end

    legacy =
      request("/api/recipes/baseline")
      |> put_req_header(
        "authorization",
        Plug.BasicAuth.encode_basic_auth("owner", String.duplicate("x", 64))
      )
      |> put_req_header("cookie", "__Host-coffee_lab_cloud=#{OwnerAccess.issue_marker(@legacy)}")

    assert gate(legacy).status == 401
    assert gate(put_req_header(legacy, "authorization", "Bearer unused")).status == 401
    assert gate(delete_req_header(request("/recipes"), "x-forwarded-proto")).status == 403

    assert gate(put_req_header(request("/recipes"), "origin", "https://evil.invalid")).status ==
             403

    assert gate(request("/_health")).status == 200
    assert gate(request("/legal/missing-file")).status == 404
    assert gate(request("/auth/signed-out")).resp_body =~ "/legal/index.html"
  end

  test "direct Account navigation starts OIDC without exposing a page" do
    {conn, params} = start("/account")
    assert conn.status == 303
    assert params["client_id"] == @client_id
    assert params["scope"] == "openid"
  end

  @tag :database
  test "direct Account login returns to Account after the validated provider callback", %{
    key: key
  } do
    {start, params} = start("/account")
    install_token(key, params)
    signed_in = callback(start, params["state"])
    assert signed_in.status == 303
    assert get_resp_header(signed_in, "location") == ["/account"]
  end

  test "hosted MCP routing retains its independent transport boundary in OIDC mode" do
    Application.put_env(:coffee_lab, :cloud_mcp_enabled, true)
    assert CoffeeLab.MCP.Router.trusted_transport?(request("/mcp"))
    refute CoffeeLab.MCP.Router.trusted_transport?(%{request("/mcp") | host: "attacker.invalid"})

    assert CoffeeLab.MCP.Auth.transport_metadata_url() ==
             @origin <> "/.well-known/oauth-protected-resource/mcp"
  end

  test "state mismatch, duplicate state, missing cookie and tampered cookie cannot exchange a code" do
    {start, params} = start()

    assert callback(start, "wrong").status == 403
    assert callback(start, params["state"], "&state=#{params["state"]}").status == 403
    assert gate(request("/auth/callback?code=test-code&state=state")).status == 403

    bad_cookie =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header("cookie", "#{@flow}=invalid")
      |> gate()

    assert bad_cookie.status == 403

    assert gate(
             request("/auth/callback?error=access_denied&state=#{params["state"]}")
             |> Plug.Test.recycle_cookies(start)
           ).status == 403

    assert gate(
             request("/auth/callback?code[]=bad&state=#{params["state"]}")
             |> Plug.Test.recycle_cookies(start)
           ).status == 403

    refute Process.get(:exchanged)
  end

  test "wrong owner, issuer, audience, nonce, signature and timing never establish a session", %{
    key: key
  } do
    {start, params} = start()
    now = System.system_time(:second)

    for changes <- [
          %{"sub" => "auth0|someone-else"},
          %{"aud" => "mcp-client"},
          %{"aud" => [@client_id, "untrusted"]},
          %{"iss" => "https://evil.invalid/"},
          %{"nonce" => "wrong"},
          %{"exp" => now - 1},
          %{"exp" => "tomorrow"},
          %{"iat" => now + 100},
          %{"nbf" => now + 100}
        ] do
      install_token(key, params, changes)
      conn = callback(start, params["state"])
      assert conn.status == 403
      refute Map.has_key?(conn.resp_cookies, @cookie)
    end

    install_token(JOSE.JWK.generate_key({:rsa, 2048}), params)
    assert callback(start, params["state"]).status == 403
  end

  test "migration preserves pending brew recovery key but not legacy session marker" do
    Application.put_env(:coffee_lab, :web_access, @legacy)
    legacy_recovery = OwnerAccess.brew_recovery_scope("coffee", 1, "recipe-id")
    marker = OwnerAccess.issue_marker(@legacy)

    Application.put_env(:coffee_lab, :web_access, @mode)
    assert OwnerAccess.brew_recovery_scope("coffee", 1, "recipe-id") == legacy_recovery
    refute OwnerAccess.valid_marker?(marker, @mode)
  end

  @tag :database
  test "successful callback establishes authenticated web session, validates PKCE, and logout revokes live view",
       %{key: key} do
    {start, params} = start()
    install_token(key, params)
    signed_in = callback(start, params["state"])
    assert signed_in.status == 303
    assert get_resp_header(signed_in, "location") == ["/recipes"]
    exchanged = Process.get(:exchanged)
    assert exchanged["grant_type"] == "authorization_code"
    assert exchanged["client_id"] == @client_id
    assert exchanged["code"] == "test-code"

    assert Base.url_encode64(:crypto.hash(:sha256, exchanged["code_verifier"]), padding: false) ==
             params["code_challenge"]

    # The provider consumes the code; retaining the encrypted flow cookie
    # cannot establish a second session with that authorization response.
    assert callback(start, params["state"]).status == 403
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1

    token = signed_in.resp_cookies[@cookie].value
    assert {:ok, _digest} = OwnerSessions.authenticate(token, OwnerAccess.oidc_scope(@mode))
    existing_login = request("/auth/login") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert get_resp_header(existing_login, "location") == ["/brew"]
    refute Map.has_key?(existing_login.resp_cookies, @flow)

    page = request("/brew") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert page.status == 200
    assert page.resp_body =~ ~s(data-owner-sign-out="true")

    for path <- ["/recipes", "/timer", "/account"] do
      view_page = request(path) |> Plug.Test.recycle_cookies(signed_in) |> gate()
      assert view_page.status == 200
      assert view_page.resp_body =~ ~s(action="/auth/logout")
      assert view_page.resp_body =~ ~s(href="/legal/index.html")
      assert view_page.resp_body =~ ~s(href="/account")
    end

    account = request("/account") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert account.resp_body =~ "Sign-in &amp; security"
    assert account.resp_body =~ "Forgot password"
    assert account.resp_body =~ "Passkeys"

    assert {:ok, view, _html} = live(page)
    marker = get_session(page, "coffee_lab_owner")
    assert OwnerAccess.valid_marker?(marker, @mode)

    sign_out = request("/auth/logout", :post) |> Plug.Test.recycle_cookies(signed_in)
    assert gate(sign_out).status == 403
    assert gate(put_req_header(sign_out, "origin", "https://evil.invalid")).status == 403

    signed_out = gate(put_req_header(sign_out, "origin", @origin))
    assert signed_out.status == 303
    assert get_resp_header(signed_out, "location") == ["/auth/signed-out"]
    refute OwnerAccess.valid_marker?(marker, @mode)
    assert :error = OwnerSessions.authenticate(token, OwnerAccess.oidc_scope(@mode))

    assert {:error, {:redirect, %{to: "/"}}} = render_click(view, "save_recipe", %{})

    assert gate(request("/api/recipes/baseline") |> Plug.Test.recycle_cookies(signed_in)).status ==
             401
  end

  @tag :database
  test "expiry invalidates all existing markers and a changed authorization scope cannot reuse a session" do
    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, token} = OwnerSessions.issue(scope)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    assert :error = OwnerSessions.authenticate(token, :crypto.hash(:sha256, "changed"))
    assert OwnerSessions.valid?(digest, scope)

    assert {:ok, replacement} = OwnerSessions.issue(scope, digest)
    refute OwnerSessions.valid?(digest, scope)
    assert {:ok, digest} = OwnerSessions.authenticate(replacement, scope)
    token = replacement

    Repo.update_all(from(s in OwnerSessions.Session, where: s.token_hash == ^digest),
      set: [
        expires_at: DateTime.utc_now() |> DateTime.add(-1, :second) |> DateTime.truncate(:second)
      ]
    )

    refute OwnerSessions.valid?(digest, scope)
    assert :error = OwnerSessions.authenticate(token, scope)
  end
end
