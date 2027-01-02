defmodule CoffeeLabWeb.OIDCAccess do
  @moduledoc "Handles anonymous login and authenticated logout at the cloud front door."

  import Plug.Conn

  alias CoffeeLab.WebAuth.{BrowserProfile, OIDC, OwnerSessions, PasskeyStatus, PasswordReset}
  alias CoffeeLabWeb.{Endpoint, OwnerAccess}

  @cookie "__Host-coffee_lab_oidc"
  @flow_cookie "__Host-coffee_lab_oidc_flow"
  @flow_salt "coffee-lab:web-oidc-flow:v2"
  @passkey_flow_cookie "__Host-coffee_lab_passkey_flow"
  @passkey_flow_salt "coffee-lab:web-passkey-flow:v1"
  @verification_cookie "__Host-coffee_lab_verify_flow"
  @verification_salt "coffee-lab:web-verification-flow:v1"
  @flow_age 300
  @legal_static Plug.Static.init(
                  at: "/legal",
                  from: {:coffee_lab, "priv/static/legal"},
                  cache_control_for_etags: "no-store",
                  cache_control_for_vsn_requests: "no-store"
                )

  def authorize(conn, {:cloud, origin, _host, %{method: :oidc} = settings} = access) do
    conn = fetch_cookies(conn)

    case {conn.method, conn.request_path} do
      {"GET", "/auth/callback"} ->
        callback(conn, settings, origin, access)

      {"GET", "/auth/login"} ->
        login(conn, settings, origin, access)

      {"GET", "/auth/signed-out"} ->
        signed_out(conn)

      {"GET", "/auth/reset-requested"} ->
        page(
          conn,
          200,
          "Check your email",
          "Password recovery was requested. Existing Coffee Lab browser sessions have been signed out."
        )

      {"POST", "/auth/logout"} ->
        logout(conn, access)

      _ ->
        if legal_page?(conn), do: legal(conn), else: authenticate(conn, settings, origin, access)
    end
  end

  defp login(conn, settings, origin, access) do
    case session(conn, access) do
      {:ok, _digest} -> redirect(conn, "/brew")
      :error -> begin_login(conn, settings, origin, access)
      {:error, :session_unavailable} -> session_unavailable(conn)
    end
  end

  # The source offer is deliberately public. Only the generated legal directory
  # is reachable through this static plug, never the app bundle or recipe API.
  defp legal_page?(%Plug.Conn{method: method, path_info: ["legal" | _]}),
    do: method in ["GET", "HEAD"]

  defp legal_page?(_), do: false

  defp legal(conn) do
    conn =
      conn
      |> put_resp_header("referrer-policy", "no-referrer")
      |> put_resp_header("x-content-type-options", "nosniff")
      |> Plug.Static.call(@legal_static)

    if conn.halted, do: conn, else: conn |> send_resp(404, "Not found") |> halt()
  end

  defp authenticate(conn, settings, origin, access) do
    case session(conn, access) do
      {:ok, digest} ->
        conn
        |> delete_req_header("authorization")
        |> put_private(:coffee_lab_oidc_session, digest)

      :error ->
        if browser_page?(conn) do
          begin_login(conn, settings, origin, access)
        else
          conn |> send_resp(401, "Sign-in required") |> halt()
        end

      {:error, :session_unavailable} ->
        session_unavailable(conn)
    end
  end

  defp browser_page?(%Plug.Conn{method: "GET", path_info: path} = conn) do
    get_req_header(conn, "upgrade") == [] and
      (path == [] or List.first(path) in ["brew", "recipes", "timer", "catalog", "account"])
  end

  defp browser_page?(_), do: false

  @doc "Verify recent provider authentication for the current recovery session."
  def reauthenticate(conn, {:cloud, origin, _host, %{method: :oidc} = settings} = access) do
    scope = OwnerAccess.oidc_scope(access)

    with true <- PasswordReset.enabled?(settings),
         {:ok, digest} <- session(fetch_cookies(conn), access),
         {:ok, generation} <- OwnerSessions.generation(scope),
         {:ok, %{url: url, session_params: params}} <-
           OIDC.authorize_url(settings, origin, :password_verification),
         :ok <- OwnerSessions.begin_verification(digest, scope, generation, params.state) do
      flow = {:password_verification, scope, generation, digest, params}
      cookie = Phoenix.Token.encrypt(Endpoint, @verification_salt, flow)

      conn
      |> put_resp_cookie(@verification_cookie, cookie, cookie_options(@flow_age))
      |> redirect(url)
    else
      {:error, :session_unavailable} -> session_unavailable(conn)
      _ -> recovery_error(conn, 503, "Password verification could not start. Please try again.")
    end
  end

  defp begin_login(conn, settings, origin, access) do
    scope = OwnerAccess.oidc_scope(access)

    with {:ok, generation} <- OwnerSessions.generation(scope),
         {:ok, %{url: url, session_params: params}} <- OIDC.authorize_url(settings, origin) do
      flow = {scope, generation, params, return_path(conn)}
      cookie = Phoenix.Token.encrypt(Endpoint, @flow_salt, flow)

      # The authorization server returns via a cross-site top-level GET.
      conn
      |> put_resp_cookie(@flow_cookie, cookie, cookie_options(@flow_age))
      |> redirect(url)
    else
      {:error, :session_unavailable} -> session_unavailable(conn)
      {:error, _reason} -> login_error(conn, 503, "Sign-in is temporarily unavailable.")
    end
  end

  @doc "Request a delegated passkey list without changing the current session."
  def check_passkeys(conn, {:cloud, origin, _host, %{method: :oidc} = settings} = access) do
    scope = OwnerAccess.oidc_scope(access)

    with true <- PasskeyStatus.enabled?(settings),
         {:ok, digest} <- session(conn |> fetch_cookies(), access),
         {:ok, generation} <- OwnerSessions.generation(scope),
         :ok <- OwnerSessions.check_generation(digest, scope, generation),
         {:ok, %{url: url, session_params: params}} <-
           OIDC.authorize_url(settings, origin, :passkey_status),
         :ok <- OwnerSessions.begin_passkey_check(digest, scope, generation, params.state) do
      flow = {:passkey_status, scope, generation, digest, params}
      cookie = Phoenix.Token.encrypt(Endpoint, @passkey_flow_salt, flow)

      conn
      |> put_resp_cookie(@passkey_flow_cookie, cookie, cookie_options(@flow_age))
      |> redirect(url)
    else
      # Another tab may already have started or completed the silent check.
      # Return to the account instead of replacing its pending authorization.
      {:error, :passkey_not_due} -> redirect(conn, "/account")
      {:error, :session_unavailable} -> session_unavailable(conn)
      _ -> account_error(conn, 503, "Passkey status could not be checked.")
    end
  end

  defp return_path(conn) do
    if browser_page?(conn) and
         Regex.match?(~r/\A\/[a-zA-Z0-9\/_-]{0,512}\z/, conn.request_path) and
         not String.starts_with?(conn.request_path, "//") do
      conn.request_path
    else
      "/brew"
    end
  end

  defp callback(conn, settings, origin, access) do
    conn = fetch_query_params(conn)
    scope = OwnerAccess.oidc_scope(access)

    # Each purpose shares the callback URL but uses an independent encrypted cookie.
    # A stale or ambiguous callback must not consume another pending flow.
    with {:ok, state} <- callback_state(conn) do
      case {matching_sign_in(conn, scope, state), matching_passkey_check(conn, scope, state),
            matching_verification(conn, scope, state)} do
        {{:ok, generation, params, target}, :error, :error} ->
          sign_in_callback(conn, settings, origin, access, scope, generation, params, target)

        {:error, {:ok, generation, digest, params}, :error} ->
          # The cookie may already have been replaced by a newer tab.
          # The database claim prevents reuse and the cookie expires naturally.
          passkey_callback(conn, settings, origin, access, scope, generation, digest, params)

        {:error, :error, {:ok, generation, digest, params}} ->
          verification_callback(conn, settings, origin, access, scope, generation, digest, params)

        _ ->
          login_error(conn, 403, "Sign-in could not be completed.")
      end
    else
      :error -> login_error(conn, 403, "Sign-in could not be completed.")
    end
  end

  defp matching_sign_in(conn, scope, state) do
    with {:ok, {^scope, generation, params, target}} <-
           decrypt_flow(conn, @flow_cookie, @flow_salt),
         true <- valid_flow?(generation, params),
         true <- Assent.constant_time_compare(params.state, state) do
      {:ok, generation, params, target}
    else
      _ -> :error
    end
  end

  defp matching_passkey_check(conn, scope, state) do
    with {:ok, {:passkey_status, ^scope, generation, digest, params}} <-
           decrypt_flow(conn, @passkey_flow_cookie, @passkey_flow_salt),
         true <- valid_flow?(generation, params),
         true <- Assent.constant_time_compare(params.state, state) do
      {:ok, generation, digest, params}
    else
      _ -> :error
    end
  end

  defp matching_verification(conn, scope, state) do
    with {:ok, {:password_verification, ^scope, generation, digest, params}} <-
           decrypt_flow(conn, @verification_cookie, @verification_salt),
         true <- valid_flow?(generation, params),
         true <- Assent.constant_time_compare(params.state, state) do
      {:ok, generation, digest, params}
    else
      _ -> :error
    end
  end

  defp decrypt_flow(conn, cookie, salt) do
    Phoenix.Token.decrypt(Endpoint, salt, conn.req_cookies[cookie], max_age: @flow_age)
  end

  defp callback_state(%Plug.Conn{query_params: %{"state" => state}, query_string: query})
       when is_binary(state) and byte_size(state) in 1..128 and byte_size(query) <= 8192 do
    state_count = Enum.count(URI.query_decoder(query), fn {key, _value} -> key == "state" end)
    if state_count == 1, do: {:ok, state}, else: :error
  end

  defp callback_state(_), do: :error

  defp sign_in_callback(conn, settings, origin, access, scope, generation, params, target) do
    with true <- valid_flow?(generation, params),
         true <- valid_callback_params?(conn),
         {:ok, previous_digest} <- previous_digest(conn, access),
         {:ok, ^generation} <- OwnerSessions.generation(scope),
         {:ok, %{user: %{"sub" => subject} = user}} <-
           OIDC.callback(settings, origin, params, conn.query_params),
         true <- subject == settings.owner_sub,
         {:ok, token} <-
           OwnerSessions.issue(
             scope,
             generation,
             previous_digest,
             user["reset_authorized_until"],
             user["recovery_email_verified"],
             BrowserProfile.from_headers(get_req_header(conn, "user-agent"))
           ) do
      conn
      |> delete_resp_cookie(@flow_cookie, cookie_options(0))
      |> put_resp_cookie(@cookie, token, cookie_options(OwnerSessions.lifetime()))
      |> redirect(target)
    else
      {:error, :session_unavailable} ->
        session_unavailable(conn)

      _ ->
        conn
        |> delete_resp_cookie(@flow_cookie, cookie_options(0))
        |> login_error(403, "Sign-in could not be completed.")
    end
  end

  defp verification_callback(conn, settings, origin, access, scope, generation, digest, params) do
    with true <- PasswordReset.enabled?(settings),
         {:ok, ^digest} <- session(conn, access),
         true <- valid_callback_params?(conn),
         :ok <- OwnerSessions.claim_verification(digest, scope, generation, params.state),
         {:ok,
          %{user: %{"sub" => subject, "reset_authorized_until" => %DateTime{} = expiry} = user}} <-
           OIDC.callback(settings, origin, params, conn.query_params, :password_verification),
         true <- subject == settings.owner_sub,
         {:ok, token} <-
           OwnerSessions.complete_verification(
             digest,
             scope,
             generation,
             params.state,
             expiry,
             user["recovery_email_verified"]
           ) do
      # A newer verification may replace the cookie while this callback waits
      # for the provider. Only a successful session rotation consumes it.
      conn
      |> delete_resp_cookie(@verification_cookie, cookie_options(0))
      |> put_resp_cookie(@cookie, token, cookie_options(OwnerSessions.lifetime()))
      |> redirect("/account")
    else
      {:error, :session_unavailable} ->
        session_unavailable(conn)

      _ ->
        recovery_error(
          conn,
          403,
          "Password verification could not be completed. Please try again."
        )
    end
  end

  defp passkey_callback(conn, settings, origin, access, scope, generation, digest, params) do
    with true <- PasskeyStatus.enabled?(settings),
         true <- valid_flow?(generation, params),
         {:ok, ^digest} <- session(conn, access),
         :ok <- OwnerSessions.check_generation(digest, scope, generation),
         true <- valid_status_response?(conn, params.state),
         :ok <- OwnerSessions.claim_passkey_check(digest, scope, generation, params.state),
         {:ok, result} <-
           read_passkey_status(conn, settings, origin, scope, generation, digest, params),
         :ok <- OwnerSessions.save_passkey_status(digest, scope, generation, params.state, result) do
      redirect(conn, "/account")
    else
      {:error, :session_unavailable} -> session_unavailable(conn)
      _ -> account_error(conn, 403, "Account verification could not be completed.")
    end
  end

  defp read_passkey_status(conn, settings, origin, scope, generation, digest, params) do
    with true <- valid_callback_params?(conn),
         {:ok, %{user: %{"sub" => subject}, token: token}} <-
           OIDC.callback(settings, origin, params, conn.query_params, :passkey_status),
         true <- subject == settings.owner_sub,
         :ok <- OwnerSessions.check_generation(digest, scope, generation) do
      {:ok, PasskeyStatus.fetch(settings, token)}
    else
      {:error, :session_unavailable} = error -> error
      _ -> {:ok, :unavailable}
    end
  end

  defp valid_flow?(generation, %{state: state, nonce: nonce, code_verifier: verifier}) do
    is_integer(generation) and generation >= 0 and
      Enum.all?([state, nonce, verifier], &is_binary/1)
  end

  defp valid_flow?(_, _), do: false

  # Provider denials have no code. Accept only a single matching state and a
  # single bounded error value, and do not forward the provider's message.
  defp valid_status_response?(
         %Plug.Conn{query_params: %{"state" => state} = params, query_string: query} = conn,
         expected
       )
       when is_binary(state) and byte_size(query) <= 8192 do
    keys = URI.query_decoder(query) |> Enum.map(&elem(&1, 0)) |> Enum.frequencies()

    valid_error? =
      is_binary(params["error"]) and byte_size(params["error"]) in 1..128 and
        keys["error"] == 1 and not Map.has_key?(params, "code")

    keys["state"] == 1 and Assent.constant_time_compare(expected, state) and
      (valid_callback_params?(conn) or valid_error?)
  end

  defp valid_status_response?(_, _), do: false

  defp valid_callback_params?(%Plug.Conn{
         query_params: %{"state" => state, "code" => code} = params,
         query_string: query
       })
       when byte_size(query) <= 8192 do
    keys = URI.query_decoder(query) |> Enum.map(&elem(&1, 0)) |> Enum.frequencies()

    is_binary(state) and byte_size(state) in 1..128 and
      is_binary(code) and byte_size(code) in 1..4096 and
      keys["state"] == 1 and keys["code"] == 1 and not Map.has_key?(params, "error")
  end

  defp valid_callback_params?(_), do: false

  defp logout(conn, access) do
    scope = OwnerAccess.oidc_scope(access)

    with {:ok, browser_id} <- OwnerSessions.logout_identity(conn.req_cookies[@cookie], scope),
         :ok <- OwnerSessions.revoke_browser(browser_id, scope) do
      conn
      |> clear_browser_session()
      |> redirect("/auth/signed-out")
    else
      {:error, :session_unavailable} -> session_unavailable(conn)
      _ -> login_error(conn, 401, "Sign-out could not be completed.")
    end
  end

  @doc "Remove app authentication cookies without changing provider sessions."
  def clear_browser_session(conn) do
    conn
    |> delete_resp_cookie(@cookie, cookie_options(0))
    |> delete_resp_cookie(@flow_cookie, cookie_options(0))
    |> delete_resp_cookie(@passkey_flow_cookie, cookie_options(0))
    |> delete_resp_cookie(@verification_cookie, cookie_options(0))
    |> delete_resp_cookie(Endpoint.oidc_session_cookie(), cookie_options(0))
  end

  defp session(conn, access),
    do: OwnerSessions.authenticate(conn.req_cookies[@cookie], OwnerAccess.oidc_scope(access))

  defp previous_digest(conn, access) do
    case session(conn, access) do
      {:ok, digest} -> {:ok, digest}
      :error -> {:ok, nil}
      {:error, :session_unavailable} = error -> error
    end
  end

  @doc "Fail closed without invalidating an existing browser session."
  def session_unavailable(conn) do
    conn =
      conn
      |> put_resp_header("cache-control", "no-store")
      |> put_resp_header("retry-after", "5")

    if conn.request_path == "/auth/callback" do
      # An exchanged authorization code cannot be replayed. Reenter through
      # the ordinary session gate rather than refreshing the callback URL.
      page(
        conn,
        503,
        "Temporarily unavailable",
        "Coffee Lab could not check your session. Return to Account to try again.",
        {"/account", "Return to Account"}
      )
    else
      message =
        if conn.method in ["GET", "HEAD"],
          do: "Coffee Lab is temporarily unavailable. Refresh the page in a moment.",
          else:
            "Coffee Lab is temporarily unavailable. Return to the previous page and try again."

      conn
      |> put_resp_content_type("text/plain")
      |> send_resp(503, message)
      |> halt()
    end
  end

  # Lax allows the callback's redirect to establish the authenticated browser
  # session. Every unsafe request still requires the exact canonical Origin.
  defp cookie_options(max_age) do
    [secure: true, http_only: true, same_site: "Lax", path: "/", max_age: max_age]
  end

  defp redirect(conn, path) do
    conn
    |> put_resp_header("referrer-policy", "no-referrer")
    |> put_resp_header("location", path)
    |> send_resp(303, "")
    |> halt()
  end

  defp signed_out(conn), do: page(conn, 200, "Signed out", "Sign in again to open your recipes.")
  defp login_error(conn, status, message), do: page(conn, status, "Sign in", message)

  defp account_error(conn, status, message),
    do: page(conn, status, "Passkey status", message, {"/account", "Return to account"})

  defp recovery_error(conn, status, message),
    do: page(conn, status, "Password verification", message, {"/account", "Return to account"})

  defp page(conn, status, title, message, {path, label} \\ {"/auth/login", "Sign in"}) do
    # These strings and URLs are application constants, never provider input.
    html = """
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>#{title} · Coffee Lab</title>
      <style>
        body { color-scheme: dark; color: #f3f3f3; font: 16px system-ui, sans-serif;
          background: radial-gradient(ellipse at 50% 38%, #303030, #151515 52%, #0a0a0a 86%);
          min-height: 100vh; min-height: 100dvh; margin: 0; display: grid; place-items: center; }
        main { width: min(85vw, 28rem); }
        .brand { font-size: .82rem; font-weight: 600; letter-spacing: .15em; }
        h1 { font-size: clamp(2rem, 4vw, 3.25rem); font-weight: 550; margin: 12px 0; }
        p { color: #bdbdbd; line-height: 1.5; }
        .action { display: inline-flex; padding: 12px 20px; border-radius: 10px;
          background: #efefed; color: #191919; font-weight: 600; text-decoration: none; }
        .source { display: block; margin-top: 24px; color: #bdbdbd; font-size: .84rem; }
      </style>
    </head>
    <body>
      <main>
        <div class="brand">COFFEE LAB</div>
        <h1>#{title}</h1>
        <p>#{message}</p>
        <a class="action" href="#{path}">#{label}</a>
        <a class="source" href="/legal/about.html" title="Source code and license" aria-label="About (source code and license)">About</a>
      </main>
    </body>
    </html>
    """

    conn
    |> put_resp_content_type("text/html")
    |> put_resp_header(
      "content-security-policy",
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
    )
    |> put_resp_header("referrer-policy", "no-referrer")
    |> put_resp_header("x-content-type-options", "nosniff")
    |> send_resp(status, html)
    |> halt()
  end
end
