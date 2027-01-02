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
  @owner_email "owner@example.invalid"
  @reset_connection "Fixture-Owner"
  @reset_auth Map.put(@auth, :password_reset, %{
                email: @owner_email,
                connection: @reset_connection
              })
  @reset_mode {:cloud, @origin, @host, @reset_auth}
  @passkey_auth Map.put(@reset_auth, :passkey_status, true)
  @passkey_mode {:cloud, @origin, @host, @passkey_auth}
  @passkey_scope "read:me:authentication_methods"
  @legacy {:cloud, @origin, @host, @legacy_digest}
  @cookie "__Host-coffee_lab_oidc"
  @flow "__Host-coffee_lab_oidc_flow"
  @passkey_flow "__Host-coffee_lab_passkey_flow"
  @verification_flow "__Host-coffee_lab_verify_flow"

  defmodule Provider do
    @behaviour Assent.HTTPAdapter

    def request(:post, "https://auth.example.invalid/oauth/token", body, _headers, _opts) do
      params = URI.decode_query(body)
      Process.put(:exchanged, params)
      if hook = Process.get(:before_exchange), do: hook.()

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
          "access_token" => Process.get(:access_token, "unused-test-token"),
          "token_type" => "Bearer",
          "id_token" => Process.get(:id_token)
        })
      end
    end

    def request(:get, "https://auth.example.invalid/.well-known/jwks.json", nil, _, _) do
      json(%{"keys" => [Process.get(:public_key)]})
    end

    def request(
          :get,
          "https://auth.example.invalid/me/v1/authentication-methods?type=passkey",
          nil,
          headers,
          _
        ) do
      Process.put(:passkey_requests, Process.get(:passkey_requests, []) ++ [headers])
      if hook = Process.get(:before_passkey_list), do: hook.()

      {:ok,
       %HTTPResponse{
         status: Process.get(:passkey_list_status, 200),
         headers: [{"content-type", "application/json"}],
         body: Jason.encode!(Process.get(:passkey_list, %{"authentication_methods" => []}))
       }}
    end

    def request(
          :post,
          "https://auth.example.invalid/dbconnections/change_password",
          body,
          headers,
          _
        ) do
      previous = Process.get(:reset_requests, [])
      Process.put(:reset_requests, [Jason.decode!(body) | previous])
      Process.put(:reset_headers, headers)

      {:ok,
       %HTTPResponse{
         status: Process.get(:reset_status, 200),
         headers: [{"content-type", "text/plain"}],
         body: "Mock provider response. Never display this."
       }}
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

  @tag :database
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
    signed_out = gate(request("/auth/signed-out"))
    assert signed_out.resp_body =~ ~s(href="/legal/about.html")
    refute signed_out.resp_body =~ ~s(href="/legal/index.html")
  end

  @tag :database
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

  @tag :database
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

  @tag :database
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

    # A form inside the ignored Studio hook would be detached when a native
    # submit makes LiveView unload. Keep the actual form in the static root.
    for owner_page <- [
          page,
          request("/recipes") |> Plug.Test.recycle_cookies(signed_in) |> gate(),
          request("/timer") |> Plug.Test.recycle_cookies(signed_in) |> gate(),
          request("/account") |> Plug.Test.recycle_cookies(signed_in) |> gate()
        ] do
      html = LazyHTML.from_document(owner_page.resp_body)

      assert Enum.count(
               LazyHTML.query(
                 html,
                 ~s(body > form#owner-sign-out-form[method="post"][action="/auth/logout"])
               )
             ) == 1

      assert Enum.count(LazyHTML.query(html, ~s(form[action="/auth/logout"]))) == 1
    end

    for path <- ["/recipes", "/timer", "/account"] do
      view_page = request(path) |> Plug.Test.recycle_cookies(signed_in) |> gate()
      assert view_page.status == 200
      assert view_page.resp_body =~ ~s(form="owner-sign-out-form")
      assert view_page.resp_body =~ ~s(href="/legal/about.html")
      refute view_page.resp_body =~ ~s(href="/legal/index.html")
      assert view_page.resp_body =~ ~s(href="/account")
    end

    account = request("/account") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert account.resp_body =~ "Sign-in &amp; security"

    assert account.resp_body
           |> LazyHTML.from_document()
           |> LazyHTML.query(".account-content > section")
           |> LazyHTML.attribute("aria-labelledby") == ["account-security", "account-session"]

    refute account.resp_body =~ "Send reset email"
    assert account.resp_body =~ "Passkeys"
    assert account.resp_body =~ "Enrollment status is not available here."
    refute account.resp_body =~ "Sign in to set up a passkey"
    assert account.resp_body =~ "Sign out all browsers"
    assert {:ok, account_view, _html} = live(account)

    refute has_element?(account_view, ~s(form[action="/account/verify"]))
    refute has_element?(account_view, ~s(form[action="/account/passkey-status"]))

    assert has_element?(
             account_view,
             ~s(form[action="/account/sign-out-all"] input[name="_csrf_token"])
           )

    assert {:ok, view, _html} = live(page)
    marker = get_session(page, "coffee_lab_owner")
    assert OwnerAccess.valid_marker?(marker, @mode)

    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, another_browser} = issue_session(scope)

    sign_out = request("/auth/logout", :post) |> Plug.Test.recycle_cookies(signed_in)
    assert gate(sign_out).status == 403
    assert gate(put_req_header(sign_out, "origin", "https://evil.invalid")).status == 403
    assert gate(put_req_header(sign_out, "origin", "null")).status == 403
    assert {:ok, _digest} = OwnerSessions.authenticate(token, scope)
    assert {:ok, _digest} = OwnerSessions.authenticate(another_browser, scope)

    signed_out = gate(put_req_header(sign_out, "origin", @origin))
    assert signed_out.status == 303
    assert signed_out.resp_cookies[@flow].max_age == 0
    assert signed_out.resp_cookies[@passkey_flow].max_age == 0
    assert signed_out.resp_cookies[@verification_flow].max_age == 0
    assert get_resp_header(signed_out, "location") == ["/auth/signed-out"]
    refute OwnerAccess.valid_marker?(marker, @mode)
    assert :error = OwnerSessions.authenticate(token, scope)
    assert {:ok, _digest} = OwnerSessions.authenticate(another_browser, scope)

    assert {:error, {:redirect, %{to: "/"}}} = render_click(view, "save_recipe", %{})

    assert gate(request("/api/recipes/baseline") |> Plug.Test.recycle_cookies(signed_in)).status ==
             401
  end

  # Select an unavailable Ecto repo only for the calling process. The real
  # sandbox session remains intact and can be revalidated after recovery.
  defp with_unavailable_repo(fun) do
    previous = Repo.put_dynamic_repo(:unavailable_owner_session_repo)

    try do
      fun.()
    after
      Repo.put_dynamic_repo(previous)
    end
  end

  defp assert_session_unavailable(response) do
    assert response.status == 503
    assert response.halted
    assert get_resp_header(response, "retry-after") == ["5"]
    assert get_resp_header(response, "cache-control") == ["no-store"]
    assert get_resp_header(response, "location") == []
    assert get_resp_header(response, "set-cookie") == []
    refute response.resp_body =~ "auth.example.invalid"
  end

  @tag :database
  test "a temporary session lookup failure never restarts authentication", %{key: key} do
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    expiry = Repo.get!(OwnerSessions.Session, digest).expires_at
    account = account_page(signed_in)

    with_unavailable_repo(fn ->
      assert {:error, :session_unavailable} = OwnerSessions.authenticate(token, scope)

      for path <- ["/brew", "/recipes", "/account", "/auth/login", "/api/recipes/baseline"] do
        request(path)
        |> Plug.Test.recycle_cookies(signed_in)
        |> gate()
        |> assert_session_unavailable()
      end

      request("/live/websocket")
      |> put_req_header("origin", @origin)
      |> put_req_header("upgrade", "websocket")
      |> Plug.Test.recycle_cookies(account)
      |> gate()
      |> assert_session_unavailable()

      post_action(account, "/account/sign-out-all")
      |> assert_session_unavailable()

      request("/auth/logout", :post)
      |> put_req_header("origin", @origin)
      |> Plug.Test.recycle_cookies(account)
      |> gate()
      |> assert_session_unavailable()

      # Anonymous session state remains distinguishable from a DB fault.
      assert gate(request("/api/recipes/baseline")).status == 401
      assert_session_unavailable(gate(request("/auth/login")))

      assert gate(put_req_header(request("/recipes"), "origin", "https://evil.invalid")).status ==
               403
    end)

    assert account_page(signed_in).status == 200
    assert {:ok, ^digest} = OwnerSessions.authenticate(token, scope)
    assert Repo.get!(OwnerSessions.Session, digest).expires_at == expiry
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
  end

  @tag :database
  test "a session outage after the front door rejects marker creation and account actions",
       %{key: key} do
    signed_in = sign_in(key)

    authorized =
      request("/account")
      |> Plug.Test.recycle_cookies(signed_in)
      |> OwnerAccess.authorize_request(@mode)

    refute authorized.halted
    assert is_binary(authorized.private[:coffee_lab_oidc_session])

    with_unavailable_repo(fn ->
      authorized
      |> CoffeeLabWeb.Endpoint.call(CoffeeLabWeb.Endpoint.init([]))
      |> assert_session_unavailable()

      # Exercise the controller's independent revalidation, after the front
      # door and browser pipeline have already authorized the request.
      authorized
      |> CoffeeLabWeb.AccountController.sign_out_all(%{})
      |> assert_session_unavailable()
    end)

    assert account_page(signed_in).status == 200
  end

  @tag :database
  test "sign-in callback preserves a previous session and flow when lookup is unavailable",
       %{key: key} do
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    {pending, params} = start()
    install_token(key, params)
    Process.delete(:exchanged)

    callback_request =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header(
        "cookie",
        "#{@cookie}=#{token}; #{@flow}=#{pending.resp_cookies[@flow].value}"
      )

    with_unavailable_repo(fn ->
      callback_request |> gate() |> assert_session_unavailable()
      refute Process.get(:exchanged)

      callback(pending, params["state"]) |> assert_session_unavailable()
      refute Process.get(:exchanged)
    end)

    assert {:ok, ^digest} = OwnerSessions.authenticate(token, scope)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1

    completed = gate(callback_request)
    assert completed.status == 303
    assert completed.resp_cookies[@flow].max_age == 0
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
    assert :error = OwnerSessions.authenticate(token, scope)
  end

  @tag :database
  test "a spent authorization code cannot force a callback retry after a session outage",
       %{key: key} do
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    {pending, params} = start()
    install_token(key, params)

    callback_request =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header(
        "cookie",
        "#{@cookie}=#{token}; #{@flow}=#{pending.resp_cookies[@flow].value}"
      )

    # Simulate losing the database during the provider exchange. The
    # authorization code is spent, but the old session must remain intact.
    previous = Repo.get_dynamic_repo()

    Process.put(:before_exchange, fn -> Repo.put_dynamic_repo(:unavailable_owner_session_repo) end)

    response =
      try do
        gate(callback_request)
      after
        Repo.put_dynamic_repo(previous)
        Process.delete(:before_exchange)
      end

    assert_session_unavailable(response)
    assert Process.get(:code_used)
    assert response.resp_body =~ ~s(href="/account")
    assert response.resp_body =~ "Return to Account"
    refute response.resp_body =~ "Refresh the page"

    assert account_page(signed_in).status == 200
    assert {:ok, ^digest} = OwnerSessions.authenticate(token, scope)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
    assert gate(request("/account")).status == 303
  end

  @tag :database
  test "passkey and password verification callbacks never call the provider during an outage",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    account = account_page(signed_in)
    {passkey_flow, passkey_params} = begin_passkey_check(account)
    {verification_flow, verification_params} = begin_verification(account)
    Process.delete(:exchanged)

    with_unavailable_repo(fn ->
      callback(passkey_flow, passkey_params["state"]) |> assert_session_unavailable()
      callback(verification_flow, verification_params["state"]) |> assert_session_unavailable()
      refute Process.get(:exchanged)
      refute Process.get(:passkey_requests)
    end)

    assert account_page(signed_in).status == 200
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
  end

  @tag :database
  test "a disconnected or connected LiveView does not authorize work during a session outage",
       %{key: key} do
    signed_in = sign_in(key)
    page = request("/brew") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    marker = get_session(page, "coffee_lab_owner")
    scope = OwnerAccess.oidc_scope(@mode)

    # The mount guard must not treat a valid signed marker as an expired
    # credential just because it cannot reach the session store.
    with_unavailable_repo(fn ->
      assert {:halt, socket} =
               OwnerAccess.on_mount(
                 :ensure_owner,
                 %{},
                 %{"coffee_lab_owner" => marker, "owner_retry_path" => "/recipes"},
                 %Phoenix.LiveView.Socket{}
               )

      assert {:redirect, %{to: "/recipes"}} = socket.redirected

      assert {:halt, socket} =
               OwnerAccess.on_mount(
                 :ensure_owner,
                 %{},
                 %{"coffee_lab_owner" => marker, "owner_retry_path" => "//evil.invalid"},
                 %Phoenix.LiveView.Socket{}
               )

      assert {:redirect, %{to: "/brew"}} = socket.redirected
    end)

    assert {:ok, view, _html} = live(page)

    # Fault only the test LiveView process after it connected successfully.
    :sys.replace_state(view.pid, fn state ->
      Repo.put_dynamic_repo(:unavailable_owner_session_repo)
      state
    end)

    assert {:error, {:redirect, %{to: "/brew"}}} = render_click(view, "save_recipe", %{})

    assert {:ok, _digest} =
             OwnerSessions.authenticate(signed_in.resp_cookies[@cookie].value, scope)

    assert account_page(signed_in).status == 200
  end

  @tag :database
  test "a LiveView navigation interrupted by session outage retries the protected route",
       %{key: key} do
    signed_in = sign_in(key)
    page = request("/brew") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, view, _html} = live(page)

    :sys.replace_state(view.pid, fn state ->
      Repo.put_dynamic_repo(:unavailable_owner_session_repo)
      state
    end)

    assert {:error, {:redirect, %{to: "/brew/not-yet-loaded/1"}}} =
             render_patch(view, "/brew/not-yet-loaded/1")
  end

  @tag :database
  test "a historical recipe view interrupted by session failure retains its revision and comparison",
       %{key: key} do
    recipe =
      CoffeeLab.Recipes.baseline()
      |> Map.merge(%{"recipe_slug" => "retry-view", "title" => "Original recipe"})

    assert {:ok, _} = CoffeeLab.Recipes.save_recipe("retry-first", recipe, 0)

    revised = Map.put(recipe, "title", "Latest recipe")
    assert {:ok, _} = CoffeeLab.Recipes.save_recipe("retry-second", revised, 1)

    signed_in = sign_in(key)
    path = "/recipes/retry-view?revision=1&compare=2&logs_1=2"
    retry = "/recipes/retry-view?compare=2&logs_1=2&revision=1"
    page = request(path) |> Plug.Test.recycle_cookies(signed_in) |> gate()
    marker = get_session(page, "coffee_lab_owner")

    assert page.status == 200

    session =
      request(path)
      |> OwnerAccess.owner_live_session()
      |> Map.put("coffee_lab_owner", marker)

    with_unavailable_repo(fn ->
      assert {:halt, socket} =
               OwnerAccess.on_mount(:ensure_owner, %{}, session, %Phoenix.LiveView.Socket{})

      assert {:redirect, %{to: ^retry}} = socket.redirected
    end)

    assert {:ok, view, _html} = live(page)
    assert has_element?(view, "#revision-1")
    assert has_element?(view, "#revision-2")

    :sys.replace_state(view.pid, fn state ->
      Repo.put_dynamic_repo(:unavailable_owner_session_repo)
      state
    end)

    assert {:error, {:redirect, %{to: ^retry}}} =
             render_click(view, "select-revisions", %{"revision" => "2"})

    recovered = request(retry) |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, recovered_view, _html} = live(recovered)
    assert has_element?(recovered_view, "#revision-1")
    assert has_element?(recovered_view, "#revision-2")
    assert has_element?(recovered_view, "#revision-1 h2", "Original recipe")
  end

  @tag :database
  test "interrupted navigation keeps the intended historical recipe revision", %{key: key} do
    recipe =
      CoffeeLab.Recipes.baseline()
      |> Map.merge(%{"recipe_slug" => "retry-nav", "title" => "Original recipe"})

    assert {:ok, _} = CoffeeLab.Recipes.save_recipe("nav-first", recipe, 0)

    assert {:ok, _} =
             CoffeeLab.Recipes.save_recipe(
               "nav-second",
               Map.put(recipe, "title", "Latest recipe"),
               1
             )

    signed_in = sign_in(key)
    page = request("/recipes/retry-nav") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, view, _html} = live(page)
    assert has_element?(view, "#revision-2")

    :sys.replace_state(view.pid, fn state ->
      Repo.put_dynamic_repo(:unavailable_owner_session_repo)
      state
    end)

    retry = "/recipes/retry-nav?revision=1"

    assert {:error, {:redirect, %{to: ^retry}}} = render_patch(view, retry)

    recovered = request(retry) |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, recovered_view, _html} = live(recovered)
    assert has_element?(recovered_view, "#revision-1")
    refute has_element?(recovered_view, "#revision-2")
  end

  @tag :database
  test "session recovery preserves an explicitly new studio draft instead of resuming playback",
       %{key: key} do
    signed_in = sign_in(key)
    retry = "/brew?new=1"
    page = request(retry) |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, view, _html} = live(page)
    assert has_element?(view, ~s(#brew-studio[data-resume-playback="false"]))

    :sys.replace_state(view.pid, fn state ->
      Repo.put_dynamic_repo(:unavailable_owner_session_repo)
      state
    end)

    assert {:error, {:redirect, %{to: ^retry}}} =
             render_click(view, "save_recipe", %{})

    recovered = request(retry) |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, recovered_view, _html} = live(recovered)
    assert has_element?(recovered_view, ~s(#brew-studio[data-resume-playback="false"]))
  end

  @tag :database
  test "an authenticated LiveView fails closed when the configured access mode changes",
       %{key: key} do
    signed_in = sign_in(key)
    page = request("/brew") |> Plug.Test.recycle_cookies(signed_in) |> gate()
    assert {:ok, view, _html} = live(page)

    Application.put_env(:coffee_lab, :web_access, :local)

    assert {:error, {:redirect, %{to: "/"}}} = render_click(view, "save_recipe", %{})
  end

  defp sign_in(key, changes \\ %{}) do
    {start, params} = start("/account")
    install_token(key, params, changes)
    signed_in = callback(start, params["state"])
    assert signed_in.status == 303
    signed_in
  end

  defp issue_session(scope, digest \\ nil) do
    {:ok, generation} = OwnerSessions.generation(scope)
    OwnerSessions.issue(scope, generation, digest)
  end

  defp fresh_claims do
    %{
      "email" => @owner_email,
      "auth_time" => System.system_time(:second),
      "email_verified" => false
    }
  end

  defp account_page(signed_in),
    do: request("/account") |> Plug.Test.recycle_cookies(signed_in) |> gate()

  defp post_action(page, path, params \\ %{}, origin \\ @origin) do
    # Reuse the browser's CSRF token and session cookie, not a test bypass.
    [_, token] = Regex.run(~r/<meta name="csrf-token" content="([^"]+)">/, page.resp_body)

    Plug.Test.conn(:post, "http://#{@host}#{path}", Map.put(params, "_csrf_token", token))
    |> put_req_header("x-forwarded-proto", "https")
    |> put_req_header("origin", origin)
    |> Plug.Test.recycle_cookies(page)
    |> gate()
  end

  defp browser_sign_in(key, user_agent) do
    {start, params} = start("/account")
    install_token(key, params)

    request("/auth/callback?code=test-code&state=#{URI.encode_www_form(params["state"])}")
    |> put_req_header("user-agent", user_agent)
    |> Plug.Test.recycle_cookies(start)
    |> gate()
  end

  defp browser_reference(page, label) do
    html = LazyHTML.from_document(page.resp_body)

    selector =
      ~s|.account-browser-row:has(button[aria-label$="(#{label})"]) input[name="browser_reference"]|

    [reference] = html |> LazyHTML.query(selector) |> LazyHTML.attribute("value")
    reference
  end

  @tag :database
  test "account lists only active owner browser sessions and signs out one remote browser", %{
    key: key
  } do
    alias CoffeeLabWeb.OwnerBrowserReference
    scope = OwnerAccess.oidc_scope(@mode)
    current = browser_sign_in(key, "Mozilla/5.0 (Macintosh) Chrome/159 secret-device-name")
    remote = browser_sign_in(key, "Mozilla/5.0 (Android) Firefox/159 secret-mobile-name")
    current_token = current.resp_cookies[@cookie].value
    remote_token = remote.resp_cookies[@cookie].value
    assert {:ok, current_digest} = OwnerSessions.authenticate(current_token, scope)
    assert {:ok, remote_digest} = OwnerSessions.authenticate(remote_token, scope)
    assert {:ok, legacy} = issue_session(scope)
    assert {:ok, legacy_digest} = OwnerSessions.authenticate(legacy, scope)
    assert {:ok, other} = issue_session(:crypto.hash(:sha256, "other owner scope"))
    assert {:ok, expired} = issue_session(scope)
    assert {:ok, expired_digest} = OwnerSessions.authenticate(expired, scope)

    Repo.update_all(from(s in OwnerSessions.Session, where: s.token_hash == ^legacy_digest),
      set: [browser_id: legacy_digest, started_at: nil, last_active_at: nil]
    )

    Repo.update_all(from(s in OwnerSessions.Session, where: s.token_hash == ^expired_digest),
      set: [
        expires_at: DateTime.utc_now() |> DateTime.add(-1, :second) |> DateTime.truncate(:second)
      ]
    )

    account = account_page(current)
    assert account.status == 200
    assert account.resp_body =~ "Chrome · macOS"
    assert account.resp_body =~ "Firefox · Android"
    assert account.resp_body =~ "This browser"
    assert account.resp_body =~ "Unknown browser"
    assert account.resp_body =~ "Signed in</dt><dd>Unknown"
    html = LazyHTML.from_document(account.resp_body)
    assert Enum.count(LazyHTML.query(html, ".account-browser-row")) == 3

    assert Enum.count(
             LazyHTML.query(html, ~s(.account-browser-row button[form="owner-sign-out-form"]))
           ) == 1

    assert Enum.count(LazyHTML.query(html, ~s(form[action="/account/sign-out-browser"]))) == 2
    refute account.resp_body =~ "secret-device-name"
    refute account.resp_body =~ "secret-mobile-name"
    refute inspect(Repo.get!(OwnerSessions.Session, current_digest)) =~ "secret-device-name"
    refute account.resp_body =~ Base.url_encode64(legacy_digest, padding: false)
    assert {:ok, remote_id} = OwnerSessions.browser_identity(remote_digest, scope)
    refute account.resp_body =~ Base.url_encode64(remote_id, padding: false)
    reference = browser_reference(account, "Firefox · Android")
    params = %{"browser_reference" => reference}

    assert Phoenix.Logger.filter_values(
             Map.merge(params, %{"password" => "fixture", "token" => "fixture"})
           ) == %{
             "browser_reference" => "[FILTERED]",
             "password" => "[FILTERED]",
             "token" => "[FILTERED]"
           }

    assert gate(request("/account/sign-out-browser", :post) |> put_req_header("origin", @origin)).status ==
             401

    assert post_action(account, "/account/sign-out-browser", params, "https://evil.invalid").status ==
             403

    assert_raise Plug.CSRFProtection.InvalidCSRFTokenError, fn ->
      request("/account/sign-out-browser", :post)
      |> put_req_header("origin", @origin)
      |> Plug.Test.recycle_cookies(account)
      |> gate()
    end

    assert post_action(account, "/account/sign-out-browser", %{
             "browser_reference" => reference <> "x"
           }).status ==
             403

    self =
      OwnerBrowserReference.issue(
        scope,
        current_digest,
        Repo.get!(OwnerSessions.Session, current_digest).browser_id
      )

    assert post_action(account, "/account/sign-out-browser", %{"browser_reference" => self}).status ==
             403

    foreign =
      OwnerBrowserReference.issue(
        :crypto.hash(:sha256, "other owner scope"),
        current_digest,
        remote_id
      )

    assert post_action(account, "/account/sign-out-browser", %{"browser_reference" => foreign}).status ==
             403

    assert post_action(account_page(remote), "/account/sign-out-browser", params).status == 403
    assert OwnerSessions.valid?(remote_digest, scope)

    # An authentic but expired reference for this actor is a recoverable
    # navigation, while another actor/scope or malformed payload stays denied.
    past = System.system_time(:second) - 901

    expired_reference =
      Phoenix.Token.encrypt(
        CoffeeLabWeb.Endpoint,
        "coffee-lab:web-browser-revoke:v1",
        {scope, current_digest, remote_id},
        signed_at: past
      )

    expired_response =
      post_action(account, "/account/sign-out-browser", %{
        "browser_reference" => expired_reference
      })

    assert expired_response.status == 303
    assert get_resp_header(expired_response, "location") == ["/account"]
    assert account_page(expired_response).resp_body =~ "Session list expired. Try again."

    foreign_expired =
      Phoenix.Token.encrypt(
        CoffeeLabWeb.Endpoint,
        "coffee-lab:web-browser-revoke:v1",
        {scope, remote_digest, remote_id},
        signed_at: past
      )

    assert post_action(account, "/account/sign-out-browser", %{
             "browser_reference" => foreign_expired
           }).status ==
             403

    assert OwnerSessions.valid?(remote_digest, scope)

    remote_page = request("/brew") |> Plug.Test.recycle_cookies(remote) |> gate()
    assert {:ok, remote_live, _html} = live(remote_page)
    assert {:ok, current_live, _html} = live(account)
    response = post_action(account, "/account/sign-out-browser", params)
    assert response.status == 303
    assert get_resp_header(response, "location") == ["/account"]
    refute Map.has_key?(response.resp_cookies, @cookie)
    assert_redirect(remote_live, "/auth/signed-out")
    assert has_element?(current_live, "#coffee-account")
    refute OwnerSessions.valid?(remote_digest, scope)
    assert OwnerSessions.valid?(current_digest, scope)
    assert OwnerSessions.valid?(legacy_digest, scope)

    assert {:ok, _} =
             OwnerSessions.authenticate(other, :crypto.hash(:sha256, "other owner scope"))

    assert account_page(remote).status == 303
    refute account_page(current).resp_body =~ "Firefox · Android"
    assert post_action(account, "/account/sign-out-browser", params).status == 303
    assert OwnerSessions.valid?(current_digest, scope)
  end

  @tag :database
  test "browser list is bounded, activity is throttled and preserves expiry", %{key: key} do
    scope = OwnerAccess.oidc_scope(@mode)
    current = browser_sign_in(key, "Mozilla/5.0 (Windows NT 10.0) Edg/159")
    assert {:ok, digest} = OwnerSessions.authenticate(current.resp_cookies[@cookie].value, scope)
    initial = Repo.get!(OwnerSessions.Session, digest)
    stale = DateTime.utc_now() |> DateTime.add(-301, :second) |> DateTime.truncate(:second)

    Repo.update_all(from(s in OwnerSessions.Session, where: s.token_hash == ^digest),
      set: [last_active_at: stale]
    )

    for _ <- 1..21, do: assert({:ok, _} = issue_session(scope))
    account = account_page(current)
    updated = Repo.get!(OwnerSessions.Session, digest)
    assert DateTime.compare(updated.last_active_at, stale) == :gt
    assert updated.expires_at == initial.expires_at
    assert updated.started_at == initial.started_at
    assert account.resp_body =~ "Showing up to 20 active browsers"

    action_labels =
      account.resp_body
      |> LazyHTML.from_document()
      |> LazyHTML.query(".account-browser-row form button")
      |> LazyHTML.attribute("aria-label")

    assert length(action_labels) == 19
    assert length(Enum.uniq(action_labels)) == 19
    assert "Sign out browser 2 (Unknown browser)" in action_labels

    assert {:ok, {[%{current: true, browser: "Edge", operating_system: "Windows"} | rest], true}} =
             OwnerSessions.list_browsers(digest, scope)

    assert length(rest) == 19
    assert account_page(current).status == 200
    assert Repo.get!(OwnerSessions.Session, digest).last_active_at == updated.last_active_at
    assert :error = OwnerSessions.check_activity(digest, :crypto.hash(:sha256, "other scope"))
  end

  @tag :database
  test "remote revocation serializes with verification rotation and rejects stale actors", %{
    key: key
  } do
    alias CoffeeLabWeb.OwnerBrowserReference
    scope = OwnerAccess.oidc_scope(@mode)
    current = browser_sign_in(key, "Mozilla/5.0 (Macintosh) Chrome/159")
    target = browser_sign_in(key, "Mozilla/5.0 (Android) Firefox/159")

    assert {:ok, actor_digest} =
             OwnerSessions.authenticate(current.resp_cookies[@cookie].value, scope)

    assert {:ok, target_digest} =
             OwnerSessions.authenticate(target.resp_cookies[@cookie].value, scope)

    target_record = Repo.get!(OwnerSessions.Session, target_digest)
    reference = browser_reference(account_page(current), "Firefox · Android")
    assert {:ok, target_id} = OwnerBrowserReference.resolve(reference, scope, actor_digest)
    assert target_id == target_record.browser_id
    assert {:ok, generation} = OwnerSessions.generation(scope)
    expiry = DateTime.utc_now() |> DateTime.add(120, :second) |> DateTime.truncate(:second)

    assert :ok =
             OwnerSessions.begin_verification(
               target_digest,
               scope,
               generation,
               "target-verification"
             )

    assert :ok =
             OwnerSessions.claim_verification(
               target_digest,
               scope,
               generation,
               "target-verification"
             )

    assert {:ok, rotated} =
             OwnerSessions.complete_verification(
               target_digest,
               scope,
               generation,
               "target-verification",
               expiry,
               true
             )

    assert {:ok, rotated_digest} = OwnerSessions.authenticate(rotated, scope)
    rotated_record = Repo.get!(OwnerSessions.Session, rotated_digest)
    assert rotated_record.browser_id == target_record.browser_id
    assert rotated_record.browser == target_record.browser
    assert rotated_record.operating_system == target_record.operating_system
    assert rotated_record.started_at == target_record.started_at
    assert rotated_record.last_active_at == target_record.last_active_at
    assert {:ok, :ok} = OwnerSessions.revoke_other_browser(actor_digest, scope, target_id)
    refute OwnerSessions.valid?(rotated_digest, scope)

    assert {:ok, pending} = issue_session(scope)
    assert {:ok, pending_digest} = OwnerSessions.authenticate(pending, scope)
    assert {:ok, pending_id} = OwnerSessions.browser_identity(pending_digest, scope)
    assert :ok = OwnerSessions.begin_verification(pending_digest, scope, generation, "pending")
    assert :ok = OwnerSessions.claim_verification(pending_digest, scope, generation, "pending")
    assert {:ok, :ok} = OwnerSessions.revoke_other_browser(actor_digest, scope, pending_id)

    assert {:error, :invalid_session} =
             OwnerSessions.complete_verification(
               pending_digest,
               scope,
               generation,
               "pending",
               expiry,
               true
             )

    assert :ok = OwnerSessions.revoke_all(actor_digest, scope)

    assert {:error, :invalid_session} =
             OwnerSessions.revoke_other_browser(actor_digest, scope, target_id)
  end

  @tag :database
  test "configured recovery uses the pinned email, requires CSRF and fresh owner proof, and revokes every app session",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    {start, params} = start("/account")
    assert params["scope"] == "openid email"
    assert params["max_age"] == "0"
    install_token(key, params, fresh_claims())
    signed_in = callback(start, params["state"])
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@reset_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    assert OwnerSessions.reset_authorized?(digest, scope)
    assert {:ok, other_token} = issue_session(scope)
    other_scope = :crypto.hash(:sha256, "other web app")
    assert {:ok, unrelated} = issue_session(other_scope)

    account = account_page(signed_in)
    assert account.resp_body =~ "Send reset email"
    assert account.resp_body =~ @owner_email
    assert account.resp_body =~ "Not verified"
    assert OwnerSessions.recovery_email_verified(digest, scope) == false
    refute inspect(Repo.get!(OwnerSessions.Session, digest)) =~ @owner_email

    assert account
           |> get_resp_header("cache-control")
           |> Enum.any?(&String.contains?(&1, "no-store"))

    assert account.resp_body =~
             ~s(data-confirm="Send reset email and sign out everywhere? Your saved recipes will remain.")

    unauthorized = request("/account/password-reset", :post) |> put_req_header("origin", @origin)
    assert gate(unauthorized).status == 401

    assert post_action(account, "/account/password-reset", %{}, "https://evil.invalid").status ==
             403

    assert_raise Plug.CSRFProtection.InvalidCSRFTokenError, fn ->
      request("/account/password-reset", :post)
      |> put_req_header("origin", @origin)
      |> Plug.Test.recycle_cookies(account)
      |> gate()
    end

    refute Process.get(:reset_requests)

    marker = get_session(account, "coffee_lab_owner")
    recovery = OwnerAccess.brew_recovery_scope("recipe", 1, "fixture")

    response =
      post_action(account, "/account/password-reset", %{"email" => "attacker@example.invalid"})

    assert response.status == 303
    assert response.resp_cookies[@flow].max_age == 0
    assert get_resp_header(response, "location") == ["/auth/reset-requested"]

    assert Process.get(:reset_requests) == [
             %{
               "client_id" => @client_id,
               "email" => @owner_email,
               "connection" => @reset_connection
             }
           ]

    refute Enum.any?(Process.get(:reset_headers), fn {name, _} -> name == "authorization" end)
    assert :error = OwnerSessions.authenticate(token, scope)
    assert :error = OwnerSessions.authenticate(other_token, scope)
    assert {:ok, _digest} = OwnerSessions.authenticate(unrelated, other_scope)
    refute OwnerAccess.valid_marker?(marker, @reset_mode)
    assert OwnerAccess.brew_recovery_scope("recipe", 1, "fixture") == recovery
    assert post_action(account, "/account/password-reset").status == 401
    assert length(Process.get(:reset_requests)) == 1
  end

  @tag :database
  test "recovery email status is only derived from a typed signed pinned-email claim", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)

    for {claims, expected, text} <- [
          {Map.put(fresh_claims(), "email_verified", true), true, "Verified"},
          {Map.put(fresh_claims(), "email_verified", false), false, "Not verified"},
          {Map.delete(fresh_claims(), "email_verified"), nil, "Verification status unavailable"},
          {Map.put(fresh_claims(), "email_verified", "true"), nil,
           "Verification status unavailable"},
          {Map.merge(fresh_claims(), %{
             "email" => "other@example.invalid",
             "email_verified" => true
           }), nil, "Verification status unavailable"}
        ] do
      signed_in = sign_in(key, claims)
      scope = OwnerAccess.oidc_scope(@reset_mode)

      assert {:ok, digest} =
               OwnerSessions.authenticate(signed_in.resp_cookies[@cookie].value, scope)

      assert OwnerSessions.recovery_email_verified(digest, scope) == expected
      assert account_page(signed_in).resp_body =~ @owner_email
      assert account_page(signed_in).resp_body =~ text
      refute account_page(signed_in).resp_body =~ "other@example.invalid"
    end

    # Sessions created before the additive migration have no verification status.
    scope = OwnerAccess.oidc_scope(@reset_mode)
    assert {:ok, token} = issue_session(scope)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    assert OwnerSessions.recovery_email_verified(digest, scope) == nil
  end

  @tag :database
  test "expired or mismatched identity cannot reset; verified sign-in enables only one rate-limited attempt",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)

    account =
      sign_in(key, Map.put(fresh_claims(), "auth_time", System.system_time(:second) - 301))
      |> account_page()

    assert account.resp_body =~ "Reset password"
    refute account.resp_body =~ "Send reset email"
    assert post_action(account, "/account/password-reset").status == 303
    refute Process.get(:reset_requests)

    account =
      sign_in(key, Map.put(fresh_claims(), "email", "other@example.invalid")) |> account_page()

    assert account.resp_body =~ "Reset password"
    refute account.resp_body =~ "Send reset email"
    assert post_action(account, "/account/password-reset").status == 303
    refute Process.get(:reset_requests)

    verify = post_action(account, "/account/verify")
    assert verify.status == 303
    [url] = get_resp_header(verify, "location")
    params = URI.decode_query(URI.parse(url).query)
    assert params["max_age"] == "240"
    refute Map.has_key?(params, "prompt")
    install_token(key, params, fresh_claims())
    refreshed = callback(verify, params["state"])
    assert get_resp_header(refreshed, "location") == ["/account"]
    account = account_page(refreshed)
    assert account.resp_body =~ "Send reset email"

    Process.put(:reset_status, 503)
    failed = post_action(account, "/account/password-reset")
    assert get_resp_header(failed, "location") == ["/account"]
    assert length(Process.get(:reset_requests)) == 1
    assert account_page(refreshed).status == 200
    assert Repo.aggregate(OwnerSessions.ResetLimit, :count) == 1

    assert post_action(account, "/account/password-reset").status == 303
    new_account = sign_in(key, fresh_claims()) |> account_page()
    assert post_action(new_account, "/account/password-reset").status == 303
    assert length(Process.get(:reset_requests)) == 1

    Repo.update_all(OwnerSessions.ResetLimit,
      set: [
        next_allowed_at:
          DateTime.utc_now() |> DateTime.add(-1, :second) |> DateTime.truncate(:second)
      ]
    )

    Process.put(:reset_status, 200)

    assert get_resp_header(post_action(new_account, "/account/password-reset"), "location") == [
             "/auth/reset-requested"
           ]

    assert length(Process.get(:reset_requests)) == 2
  end

  @tag :database
  test "disabled recovery never calls the provider; sign out all is scoped and revokes live authorization",
       %{key: key} do
    signed_in = sign_in(key)
    account = account_page(signed_in)
    refute account.resp_body =~ "Send reset email"
    assert post_action(account, "/account/password-reset").status == 303
    refute Process.get(:reset_requests)

    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, second} = issue_session(scope)
    other_scope = :crypto.hash(:sha256, "another instance")
    assert {:ok, unrelated} = issue_session(other_scope)
    marker = get_session(account, "coffee_lab_owner")

    assert post_action(account, "/account/sign-out-all", %{}, "https://evil.invalid").status ==
             403

    assert OwnerAccess.valid_marker?(marker, @mode)
    topic = get_session(account, "live_socket_id")
    assert is_binary(topic)
    CoffeeLabWeb.Endpoint.subscribe(topic)

    response = post_action(account, "/account/sign-out-all")
    assert_receive %Phoenix.Socket.Broadcast{topic: ^topic, event: "disconnect"}
    assert response.status == 303
    assert response.resp_cookies[@flow].max_age == 0
    assert get_resp_header(response, "location") == ["/auth/signed-out"]
    refute OwnerAccess.valid_marker?(marker, @mode)
    assert :error = OwnerSessions.authenticate(second, scope)
    assert {:ok, _digest} = OwnerSessions.authenticate(unrelated, other_scope)
  end

  @tag :database
  test "callbacks in flight across all-browser logout or accepted reset cannot establish a session",
       %{key: key} do
    for action <- [:logout, :reset] do
      scope = OwnerAccess.oidc_scope(@mode)
      signed_in = sign_in(key)
      token = signed_in.resp_cookies[@cookie].value
      assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
      {pending, params} = start("/account")
      install_token(key, params)

      # Pause the callback at the provider exchange. Revocation runs from a
      # separate process after the callback started but before session issue.
      Process.put(:before_exchange, fn ->
        task =
          Task.async(fn ->
            case action do
              :logout -> OwnerSessions.revoke_all(digest, scope)
              :reset -> OwnerSessions.revoke_after_password_reset(scope)
            end
          end)

        assert :ok = Task.await(task)
      end)

      stale = callback(pending, params["state"])
      Process.delete(:before_exchange)
      assert stale.status == 403
      refute Map.has_key?(stale.resp_cookies, @cookie)
      assert :error = OwnerSessions.authenticate(token, scope)

      fresh = sign_in(key)
      fresh_token = fresh.resp_cookies[@cookie].value
      assert {:ok, _digest} = OwnerSessions.authenticate(fresh_token, scope)
    end
  end

  defp expire_passkey_cache(digest) do
    Repo.update_all(
      from(s in OwnerSessions.Session, where: s.token_hash == ^digest),
      set: [
        passkey_checked_at:
          DateTime.utc_now() |> DateTime.add(-901, :second) |> DateTime.truncate(:second)
      ]
    )
  end

  defp begin_passkey_check(account) do
    flow = post_action(account, "/account/passkey-status")
    assert flow.status == 303
    [url] = get_resp_header(flow, "location")
    uri = URI.parse(url)
    assert uri.host == "auth.example.invalid" and uri.path == "/authorize"
    {flow, URI.decode_query(uri.query)}
  end

  defp passkey_entry(id \\ "example") do
    %{
      "id" => "passkey|" <> id,
      "type" => "passkey",
      "usage" => ["primary"],
      "created_at" => "2026-12-01T10:00:00Z",
      "credential_device_type" => "multi_device",
      "user_agent" => "fixture-device-never-persist",
      "public_key" => "fixture-key-never-persist",
      "user_handle" => "fixture-handle-never-display"
    }
  end

  @tag :database
  test "optional passkey check uses a separate CSRF-protected, delegated flow and keeps only the count",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    assert OwnerAccess.oidc_scope(@passkey_mode) == OwnerAccess.oidc_scope(@reset_mode)

    {login, normal_params} = start("/account")
    assert normal_params["scope"] == "openid email"
    assert normal_params["max_age"] == "0"
    refute Map.has_key?(normal_params, "audience")
    install_token(key, normal_params, fresh_claims())
    signed_in = callback(login, normal_params["state"])
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@passkey_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    account = account_page(signed_in)
    assert account.resp_body =~ "Passkeys have not been checked yet."
    refute account.resp_body =~ "Sign in to set up a passkey"
    assert {:ok, live_account, _html} = live(account)

    assert has_element?(
             live_account,
             ~s(form[action="/account/passkey-status"] input[name="_csrf_token"])
           )

    assert OwnerSessions.reset_authorized?(digest, scope)

    assert post_action(account, "/account/passkey-status", %{}, "https://evil.invalid").status ==
             403

    assert_raise Plug.CSRFProtection.InvalidCSRFTokenError, fn ->
      request("/account/passkey-status", :post)
      |> put_req_header("origin", @origin)
      |> Plug.Test.recycle_cookies(account)
      |> gate()
    end

    {pending, params} = begin_passkey_check(account)
    assert params["scope"] == "openid " <> @passkey_scope
    assert params["audience"] == @issuer <> "me/"
    assert params["code_challenge_method"] == "S256"
    refute Map.has_key?(params, "max_age")
    assert params["prompt"] == "none"
    refute account.resp_body =~ "Check passkeys"
    assert has_element?(live_account, ~s(form#account-passkey-refresh[hidden]))
    refute has_element?(live_account, ~s(form#account-passkey-refresh button))

    # A parallel tab or replay of the same automatic POST must not redirect
    # to Auth0, even while a provider response remains pending.
    {_, generation} = OwnerSessions.generation(scope)
    pending_record = Repo.get!(OwnerSessions.Session, digest)
    duplicate = post_action(account, "/account/passkey-status")
    assert duplicate.status == 303
    assert get_resp_header(duplicate, "location") == ["/account"]
    refute Map.has_key?(duplicate.resp_cookies, @passkey_flow)

    assert Repo.get!(OwnerSessions.Session, digest).passkey_check_hash ==
             pending_record.passkey_check_hash

    assert {:ok, ^generation} = OwnerSessions.generation(scope)
    install_token(key, params)

    Process.put(:passkey_list, %{
      "authentication_methods" => [
        passkey_entry(),
        passkey_entry("second")
        |> Map.put("confirmed", true)
        |> Map.drop(["created_at", "credential_device_type"]),
        Map.put(passkey_entry("unconfirmed"), "confirmed", false)
      ]
    })

    result = callback(pending, params["state"])
    assert result.status == 303
    assert get_resp_header(result, "location") == ["/account"]
    refute Map.has_key?(result.resp_cookies, @passkey_flow)
    refute Map.has_key?(result.resp_cookies, @flow)
    refute Map.has_key?(result.resp_cookies, @cookie)
    assert OwnerSessions.valid?(digest, scope)
    assert OwnerSessions.reset_authorized?(digest, scope)
    assert {:checked, 2, summaries, %DateTime{}} = OwnerSessions.passkey_status(digest, scope)

    assert summaries ==
             [%{"created_on" => "2026-12-01", "device_type" => "multi_device"}, %{}]

    record = Repo.get!(OwnerSessions.Session, digest)
    assert record.passkey_count == 2
    assert record.passkey_summaries == summaries

    assert record.passkey_verified_snapshot == %{
             "count" => 2,
             "summaries" => summaries,
             "verified_at" => DateTime.to_iso8601(record.passkey_checked_at)
           }

    assert is_nil(record.passkey_check_hash)
    refute record.passkey_check_claimed
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
    assert length(Process.get(:passkey_requests)) == 1

    [headers] = Process.get(:passkey_requests)
    assert {"authorization", "Bearer unused-test-token"} in headers
    assert {"accept", "application/json"} in headers

    view = account_page(signed_in)
    assert view.resp_body =~ "2 passkeys registered."
    assert view.resp_body =~ "Last verified"
    refute view.resp_body =~ "Last attempted"
    assert view.resp_body =~ "Multi-device passkey"
    assert view.resp_body =~ "2026-12-01"
    assert view.resp_body =~ "Passkey 1"
    assert view.resp_body =~ "Passkey 2"
    refute view.resp_body =~ "Check again"
    refute view.resp_body =~ "account-passkey-refresh"

    assert get_resp_header(post_action(view, "/account/passkey-status"), "location") == [
             "/account"
           ]

    for forbidden <- [
          "unused-test-token",
          "fixture-key-never-persist",
          "fixture-handle-never-display",
          "fixture-device-never-persist"
        ] do
      refute view.resp_body =~ forbidden
      refute inspect(result.resp_cookies) =~ forbidden
      refute inspect(record) =~ forbidden
    end

    # Reusing the original encrypted flow cannot change the stored status.
    assert callback(pending, params["state"]).status == 403
    assert {:checked, 2, _, _} = OwnerSessions.passkey_status(digest, scope)
    assert length(Process.get(:passkey_requests)) == 1
  end

  @tag :database
  test "a failed or denied passkey lookup never becomes a false zero or logs out the owner",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key, fresh_claims())
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@passkey_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)
    Process.put(:passkey_list, %{"authentication_methods" => [passkey_entry()]})
    assert callback(pending, params["state"]).status == 303
    assert {:checked, 1, _, _} = OwnerSessions.passkey_status(digest, scope)

    expire_passkey_cache(digest)
    verified_at = Repo.get!(OwnerSessions.Session, digest).passkey_checked_at
    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)
    Process.put(:passkey_list_status, 403)
    failed = callback(pending, params["state"])
    assert failed.status == 303
    assert {:stale, 1, summaries, ^verified_at, _} = OwnerSessions.passkey_status(digest, scope)
    assert OwnerSessions.valid?(digest, scope)
    refute Map.has_key?(failed.resp_cookies, @cookie)

    account = account_page(signed_in)
    assert account.resp_body =~ "Current passkey status unavailable."
    assert account.resp_body =~ "Last attempted"
    assert account.resp_body =~ "Last verified"
    assert account.resp_body =~ "Previous result: 1 passkey registered."
    assert account.resp_body =~ "Previously verified passkeys"
    refute account.resp_body =~ "No passkeys registered."
    record = Repo.get!(OwnerSessions.Session, digest)
    assert is_nil(record.passkey_count)
    assert is_nil(record.passkey_summaries)

    assert record.passkey_verified_snapshot == %{
             "count" => 1,
             "summaries" => summaries,
             "verified_at" => DateTime.to_iso8601(verified_at)
           }

    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(account)
    denied = request("/auth/callback?error=login_required&state=#{params["state"]}")
    denied = denied |> Plug.Test.recycle_cookies(pending) |> gate()
    assert denied.status == 303
    assert OwnerSessions.valid?(digest, scope)
    assert length(Process.get(:passkey_requests)) == 2
    assert {:stale, 1, ^summaries, ^verified_at, _} = OwnerSessions.passkey_status(digest, scope)
    refute account_page(signed_in).resp_body =~ "account-passkey-refresh"

    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params, %{"sub" => "auth0|other"})
    assert callback(pending, params["state"]).status == 303
    assert length(Process.get(:passkey_requests)) == 2
    assert {:stale, 1, ^summaries, ^verified_at, _} = OwnerSessions.passkey_status(digest, scope)
    assert OwnerSessions.valid?(digest, scope)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1

    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)
    Process.put(:passkey_list_status, 200)
    Process.put(:passkey_list, %{"authentication_methods" => []})
    assert callback(pending, params["state"]).status == 303
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(digest, scope)
    refreshed = account_page(signed_in)
    assert refreshed.resp_body =~ "No passkeys registered."
    refute refreshed.resp_body =~ "Previous result:"
  end

  @tag :database
  test "status callbacks require the initiating session and cannot cross revocation or supersede a newer flow",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@passkey_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)

    assert callback(pending, "wrong-state").status == 403
    assert callback(pending, params["state"], "&state=#{params["state"]}").status == 403

    anonymous =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header("cookie", "#{@passkey_flow}=#{pending.resp_cookies[@passkey_flow].value}")
      |> gate()

    assert anonymous.status == 403
    refute Map.has_key?(anonymous.resp_cookies, @cookie)
    refute Process.get(:passkey_requests)

    expire_passkey_cache(digest)
    {newer, newer_params} = begin_passkey_check(account_page(signed_in))
    assert callback(pending, params["state"]).status == 403

    # Real browsers send the latest cookie, even when an older tab returns first.
    stale = callback(newer, params["state"])
    assert stale.status == 403
    refute Map.has_key?(stale.resp_cookies, @passkey_flow)
    refute Map.has_key?(stale.resp_cookies, @flow)
    malformed = callback(newer, newer_params["state"], "&state=#{params["state"]}")
    assert malformed.status == 403
    refute Map.has_key?(malformed.resp_cookies, @passkey_flow)
    refute Map.has_key?(malformed.resp_cookies, @flow)
    refute Process.get(:passkey_requests)
    install_token(key, newer_params)
    assert callback(newer, newer_params["state"]).status == 303
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(digest, scope)
    assert account_page(signed_in).resp_body =~ "No passkeys registered."

    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)

    Process.put(:before_passkey_list, fn ->
      task = Task.async(fn -> OwnerSessions.revoke_all(digest, scope) end)
      assert :ok = Task.await(task)
    end)

    result = callback(pending, params["state"])
    assert result.status == 403
    refute Map.has_key?(result.resp_cookies, @cookie)
    assert :error = OwnerSessions.authenticate(token, scope)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 0
    assert :unknown = OwnerSessions.passkey_status(digest, scope)
  end

  @tag :database
  test "late passkey callback preserves a newer flow cookie", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    scope = OwnerAccess.oidc_scope(@passkey_mode)

    assert {:ok, digest} =
             OwnerSessions.authenticate(signed_in.resp_cookies[@cookie].value, scope)

    legacy_time = DateTime.utc_now() |> DateTime.add(-901, :second) |> DateTime.truncate(:second)
    legacy_summaries = [%{"created_on" => "2026-12-01"}]

    Repo.update_all(from(s in OwnerSessions.Session, where: s.token_hash == ^digest),
      set: [
        passkey_count: 2,
        passkey_summaries: legacy_summaries,
        passkey_checked_at: legacy_time
      ]
    )

    assert {:checked, 2, ^legacy_summaries, ^legacy_time} =
             OwnerSessions.passkey_status(digest, scope)

    account = account_page(signed_in)
    assert account.resp_body =~ "2 passkeys registered."
    assert account.resp_body =~ "Passkey 1"
    assert account.resp_body =~ "Passkey 2"
    {first, first_params} = begin_passkey_check(account)
    install_token(key, first_params)

    Process.put(:before_passkey_list, fn ->
      expire_passkey_cache(digest)
      Process.put(:newer_passkey, begin_passkey_check(account))
    end)

    late = callback(first, first_params["state"])
    Process.delete(:before_passkey_list)
    {newer, newer_params} = Process.get(:newer_passkey)

    assert late.status == 403
    refute Map.has_key?(late.resp_cookies, @passkey_flow)

    assert {:stale, 2, ^legacy_summaries, ^legacy_time, _} =
             OwnerSessions.passkey_status(digest, scope)

    stale_account = account_page(signed_in)
    assert stale_account.resp_body =~ "Previous result: 2 passkeys registered."
    assert stale_account.resp_body =~ "Passkey 2"

    assert length(
             LazyHTML.query(
               LazyHTML.from_document(stale_account.resp_body),
               ~s(ul[aria-label="Previously verified passkeys"] li)
             )
             |> Enum.to_list()
           ) == 2

    install_token(key, newer_params)
    assert callback(newer, newer_params["state"]).status == 303
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(digest, scope)
    assert callback(newer, newer_params["state"]).status == 403
  end

  @tag :database
  test "an abandoned optional lookup is bounded and doesn't expire the owner session", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    scope = OwnerAccess.oidc_scope(@passkey_mode)

    assert {:ok, digest} =
             OwnerSessions.authenticate(signed_in.resp_cookies[@cookie].value, scope)

    account = account_page(signed_in)
    assert account.resp_body =~ "account-passkey-refresh"
    {_pending, _params} = begin_passkey_check(account)

    # Opening the Account page after an abandoned redirect is safe and
    # cannot kick off another lookup during the cooldown.
    reopened = account_page(signed_in)
    assert reopened.status == 200
    assert reopened.resp_body =~ "Passkey status unavailable."
    assert reopened.resp_body =~ "Last attempted"
    refute reopened.resp_body =~ "Last verified"
    refute reopened.resp_body =~ "account-passkey-refresh"
    assert OwnerSessions.valid?(digest, scope)

    assert get_resp_header(post_action(reopened, "/account/passkey-status"), "location") == [
             "/account"
           ]

    refute Process.get(:passkey_requests)

    # No previous verified result and a provider denial are distinct from a
    # successful empty result. A later abandoned refresh must keep that zero
    # explicitly historical rather than report it as currently true.
    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(reopened)
    denied = request("/auth/callback?error=login_required&state=#{params["state"]}")
    assert (denied |> Plug.Test.recycle_cookies(pending) |> gate()).status == 303
    assert {:unavailable, _} = OwnerSessions.passkey_status(digest, scope)
    assert is_nil(Repo.get!(OwnerSessions.Session, digest).passkey_verified_snapshot)

    expire_passkey_cache(digest)
    {pending, params} = begin_passkey_check(account_page(signed_in))
    install_token(key, params)
    assert callback(pending, params["state"]).status == 303
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(digest, scope)
    expire_passkey_cache(digest)
    {_pending, _params} = begin_passkey_check(account_page(signed_in))
    assert {:stale, 0, [], _, _} = OwnerSessions.passkey_status(digest, scope)
    stale = account_page(signed_in)
    assert stale.resp_body =~ "Current passkey status unavailable."
    assert stale.resp_body =~ "Previous result: No passkeys registered."
    refute stale.resp_body =~ "account-passkey-refresh"
    assert OwnerSessions.valid?(digest, scope)
  end

  @tag :database
  test "an optional passkey check preserves a pending password verification", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@passkey_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)

    verified = post_action(account_page(signed_in), "/account/verify")
    [url] = get_resp_header(verified, "location")
    verification_params = URI.decode_query(URI.parse(url).query)
    {pending, params} = begin_passkey_check(account_page(signed_in))
    refute Map.has_key?(pending.resp_cookies, @flow)
    refute Map.has_key?(pending.resp_cookies, @verification_flow)

    # Both tabs share the same browser cookie jar.
    cookies =
      Enum.join(
        [
          "#{@cookie}=#{token}",
          "#{@verification_flow}=#{verified.resp_cookies[@verification_flow].value}",
          "#{@passkey_flow}=#{pending.resp_cookies[@passkey_flow].value}"
        ],
        "; "
      )

    install_token(key, params)

    checked =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header("cookie", cookies)
      |> gate()

    assert checked.status == 303
    refute Map.has_key?(checked.resp_cookies, @passkey_flow)
    refute Map.has_key?(checked.resp_cookies, @flow)
    refute Map.has_key?(checked.resp_cookies, @verification_flow)
    refute Map.has_key?(checked.resp_cookies, @cookie)
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(digest, scope)
    snapshot = Repo.get!(OwnerSessions.Session, digest).passkey_verified_snapshot

    install_token(key, verification_params, fresh_claims())

    refreshed =
      request("/auth/callback?code=test-code&state=#{verification_params["state"]}")
      |> put_req_header(
        "cookie",
        "#{@cookie}=#{token}; #{@verification_flow}=#{verified.resp_cookies[@verification_flow].value}"
      )
      |> gate()

    assert refreshed.status == 303
    assert refreshed.resp_cookies[@verification_flow].max_age == 0
    refute Map.has_key?(refreshed.resp_cookies, @flow)
    refute Map.has_key?(refreshed.resp_cookies, @passkey_flow)

    assert {:ok, new_digest} =
             OwnerSessions.authenticate(refreshed.resp_cookies[@cookie].value, scope)

    assert OwnerSessions.reset_authorized?(new_digest, scope)
    assert {:checked, 0, [], _} = OwnerSessions.passkey_status(new_digest, scope)
    assert Repo.get!(OwnerSessions.Session, new_digest).passkey_verified_snapshot == snapshot
    refute OwnerSessions.valid?(digest, scope)
  end

  defp begin_verification(account) do
    flow = post_action(account, "/account/verify")
    assert flow.status == 303
    [url] = get_resp_header(flow, "location")
    {flow, URI.decode_query(URI.parse(url).query)}
  end

  @tag :database
  test "verification accepts only recent signed authentication and anchors the reset deadline", %{
    key: key
  } do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    signed_in = sign_in(key)
    account = account_page(signed_in)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@reset_mode)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    refute OwnerSessions.reset_authorized?(digest, scope)

    for changes <- [
          %{},
          Map.put(fresh_claims(), "auth_time", System.system_time(:second) - 241),
          Map.put(fresh_claims(), "auth_time", System.system_time(:second) + 60),
          Map.put(fresh_claims(), "auth_time", "recent"),
          Map.put(fresh_claims(), "email", "wrong@example.invalid"),
          Map.put(fresh_claims(), "sub", "auth0|wrong")
        ] do
      {flow, params} = begin_verification(account)
      install_token(key, params, changes)
      rejected = callback(flow, params["state"])
      assert rejected.status == 403
      assert rejected.resp_body =~ "Return to account"
      refute Map.has_key?(rejected.resp_cookies, @cookie)
      assert OwnerSessions.valid?(digest, scope)
      refute OwnerSessions.reset_authorized?(digest, scope)
      assert Repo.aggregate(OwnerSessions.Session, :count) == 1
    end

    {flow, params} = begin_verification(account)
    assert params["scope"] == "openid email"
    assert params["max_age"] == "240"
    assert params["code_challenge_method"] == "S256"
    refute Map.has_key?(params, "prompt")
    refute Map.has_key?(params, "audience")
    auth_time = System.system_time(:second) - 235
    install_token(key, params, Map.put(fresh_claims(), "auth_time", auth_time))
    refreshed = callback(flow, params["state"])
    assert refreshed.status == 303

    assert {:ok, new_digest} =
             OwnerSessions.authenticate(refreshed.resp_cookies[@cookie].value, scope)

    assert Repo.get!(OwnerSessions.Session, new_digest).reset_authorized_until ==
             DateTime.from_unix!(auth_time + 300)

    refute OwnerSessions.valid?(digest, scope)
    Process.delete(:exchanged)
    assert callback(flow, params["state"]).status == 403
    refute Process.get(:exchanged)
  end

  @tag :database
  test "stale password verification cannot erase a newer flow or resurrect a logged-out session",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    signed_in = sign_in(key)
    account = account_page(signed_in)
    scope = OwnerAccess.oidc_scope(@reset_mode)

    assert {:ok, _digest} =
             OwnerSessions.authenticate(signed_in.resp_cookies[@cookie].value, scope)

    {old_flow, old_params} = begin_verification(account)
    {new_flow, new_params} = begin_verification(account)
    Process.delete(:exchanged)
    assert callback(old_flow, old_params["state"]).status == 403
    rejected = callback(new_flow, old_params["state"])
    assert rejected.status == 403
    refute Map.has_key?(rejected.resp_cookies, @verification_flow)
    refute Process.get(:exchanged)
    install_token(key, new_params, fresh_claims())

    Process.put(:before_exchange, fn ->
      task =
        Task.async(fn ->
          {:ok, browser_id} =
            OwnerSessions.logout_identity(signed_in.resp_cookies[@cookie].value, scope)

          OwnerSessions.revoke_browser(browser_id, scope)
        end)

      assert :ok = Task.await(task)
    end)

    result = callback(new_flow, new_params["state"])
    assert result.status == 403
    refute Map.has_key?(result.resp_cookies, @cookie)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 0
  end

  @tag :database
  test "logout revokes a concurrently rotated browser without affecting another", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    signed_in = sign_in(key)
    token = signed_in.resp_cookies[@cookie].value
    scope = OwnerAccess.oidc_scope(@reset_mode)
    assert {:ok, browser_id} = OwnerSessions.logout_identity(token, scope)
    assert {:ok, other_token} = issue_session(scope)

    # The logout request has authenticated, but verification completes before
    # it acquires the generation lock. Revoke the replacement, not the stale digest.
    {flow, params} = begin_verification(account_page(signed_in))
    install_token(key, params, fresh_claims())
    completed = callback(flow, params["state"])
    assert completed.status == 303
    replacement = completed.resp_cookies[@cookie].value
    assert {:ok, ^browser_id} = OwnerSessions.logout_identity(replacement, scope)
    assert :ok = OwnerSessions.revoke_browser(browser_id, scope)
    assert :error = OwnerSessions.authenticate(token, scope)
    assert :error = OwnerSessions.authenticate(replacement, scope)
    assert {:ok, _digest} = OwnerSessions.authenticate(other_token, scope)
  end

  @tag :database
  test "an in-flight verification failure preserves the newer browser cookie", %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    signed_in = sign_in(key)
    account = account_page(signed_in)
    scope = OwnerAccess.oidc_scope(@reset_mode)
    token = signed_in.resp_cookies[@cookie].value
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    {first_flow, first_params} = begin_verification(account)
    install_token(key, first_params, fresh_claims())

    # Tab B begins verification while tab A is exchanging its code.
    Process.put(:before_exchange, fn ->
      Process.put(:second_verification, begin_verification(account))
    end)

    failed = callback(first_flow, first_params["state"])
    Process.delete(:before_exchange)
    {second_flow, second_params} = Process.get(:second_verification)
    assert failed.status == 403
    assert OwnerSessions.valid?(digest, scope)
    refute OwnerSessions.reset_authorized?(digest, scope)

    # Apply the actual Set-Cookie effects in browser response order: B's
    # authorization redirect first, followed by A's late error response.
    cookie_jar =
      signed_in.resp_cookies
      |> Map.merge(first_flow.resp_cookies)
      |> Map.merge(second_flow.resp_cookies)
      |> Map.merge(failed.resp_cookies)
      |> Map.reject(fn {_name, cookie} -> cookie[:max_age] == 0 end)

    assert cookie_jar[@verification_flow] == second_flow.resp_cookies[@verification_flow]
    refute Map.has_key?(failed.resp_cookies, @cookie)
    install_token(key, second_params, fresh_claims())

    completed =
      request("/auth/callback?code=test-code&state=#{second_params["state"]}")
      |> put_req_header(
        "cookie",
        Enum.map_join(cookie_jar, "; ", fn {name, cookie} -> "#{name}=#{cookie.value}" end)
      )
      |> gate()

    assert completed.status == 303
    assert completed.resp_cookies[@verification_flow].max_age == 0

    assert {:ok, new_digest} =
             OwnerSessions.authenticate(completed.resp_cookies[@cookie].value, scope)

    assert OwnerSessions.reset_authorized?(new_digest, scope)
    refute OwnerSessions.valid?(digest, scope)
    assert Repo.aggregate(OwnerSessions.Session, :count) == 1
  end

  @tag :database
  test "passkey callbacks cannot replace a session rotated by reauthentication or logout", %{
    key: key
  } do
    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    signed_in = sign_in(key)
    scope = OwnerAccess.oidc_scope(@passkey_mode)
    old_token = signed_in.resp_cookies[@cookie].value
    assert {:ok, old_digest} = OwnerSessions.authenticate(old_token, scope)
    {pending, params} = begin_passkey_check(account_page(signed_in))

    verified = post_action(account_page(signed_in), "/account/verify")
    [url] = get_resp_header(verified, "location")
    verification_params = URI.decode_query(URI.parse(url).query)
    install_token(key, verification_params, fresh_claims())
    refreshed = callback(verified, verification_params["state"])
    assert refreshed.status == 303
    new_token = refreshed.resp_cookies[@cookie].value
    assert {:ok, new_digest} = OwnerSessions.authenticate(new_token, scope)
    refute OwnerSessions.valid?(old_digest, scope)

    wrong_browser =
      request("/auth/callback?code=test-code&state=#{params["state"]}")
      |> put_req_header(
        "cookie",
        "#{@cookie}=#{new_token}; #{@passkey_flow}=#{pending.resp_cookies[@passkey_flow].value}"
      )
      |> gate()

    assert wrong_browser.status == 403
    assert wrong_browser.resp_body =~ "Return to account"
    refute Map.has_key?(wrong_browser.resp_cookies, @cookie)
    assert OwnerSessions.valid?(new_digest, scope)
    assert callback(pending, params["state"]).status == 403
    refute Process.get(:passkey_requests)
    assert account_page(refreshed).status == 200

    expire_passkey_cache(new_digest)
    {pending, params} = begin_passkey_check(account_page(refreshed))

    signed_out =
      request("/auth/logout", :post)
      |> Plug.Test.recycle_cookies(refreshed)
      |> put_req_header("origin", @origin)
      |> gate()

    assert signed_out.status == 303
    result = callback(pending, params["state"])
    assert result.status == 403
    refute Map.has_key?(result.resp_cookies, @cookie)
    refute Process.get(:passkey_requests)
    refute OwnerSessions.valid?(new_digest, scope)
  end

  @tag :database
  test "disabled passkey status cannot request provider permissions and normal password recovery verification remains separate",
       %{key: key} do
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    signed_in = sign_in(key)
    account = account_page(signed_in)
    refute account.resp_body =~ "Check passkeys"
    assert post_action(account, "/account/passkey-status").status == 403

    verified = post_action(account, "/account/verify")
    [url] = get_resp_header(verified, "location")
    params = URI.decode_query(URI.parse(url).query)
    assert params["scope"] == "openid email"
    refute Map.has_key?(params, "audience")

    Application.put_env(:coffee_lab, :web_access, @passkey_mode)
    account = account_page(signed_in)
    assert account.resp_body =~ "Passkeys have not been checked yet."
    {pending, params} = begin_passkey_check(account)
    install_token(key, params)
    Application.put_env(:coffee_lab, :web_access, @reset_mode)
    assert callback(pending, params["state"]).status == 403
    refute Process.get(:passkey_requests)
    assert account_page(signed_in).status == 200
  end

  @tag :database
  test "expiry invalidates all existing markers and a changed authorization scope cannot reuse a session" do
    scope = OwnerAccess.oidc_scope(@mode)
    assert {:ok, token} = issue_session(scope)
    assert {:ok, digest} = OwnerSessions.authenticate(token, scope)
    assert :error = OwnerSessions.authenticate(token, :crypto.hash(:sha256, "changed"))
    assert OwnerSessions.valid?(digest, scope)

    assert {:ok, replacement} = issue_session(scope, digest)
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
