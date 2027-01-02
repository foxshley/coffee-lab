defmodule CoffeeLabWeb.OwnerAccess do
  @moduledoc """
  Explicit web trust boundary for production. A supervised loopback-only Bandit
  listener calls this Plug before Phoenix dispatches HTTP or socket requests.
  Only Tailscale Serve is allowed to assert the owner identity in proxy mode.
  """
  import Plug.Conn
  import Phoenix.LiveView, only: [attach_hook: 4, redirect: 2]
  alias CoffeeLab.WebAuth.OwnerSessions
  alias CoffeeLabWeb.{CloudAccess, Endpoint, OIDCAccess, OwnerRetryRoute}

  @behaviour Plug
  @marker "coffee_lab_owner"
  @demo_marker "coffee_lab_demo"
  @salt "coffee-lab:web-owner:v1"
  @demo_salt "coffee-lab:web-demo:v1"
  @cloud_salt "coffee-lab:web-cloud:v1"
  @oidc_salt "coffee-lab:web-oidc-session:v1"
  @max_age 8 * 60 * 60

  def mode, do: Application.get_env(:coffee_lab, :web_access, :development)

  def children do
    case mode() do
      :development ->
        []

      access when access == :local or elem(access, 0) in [:owner_proxy, :demo, :cloud] ->
        if Application.fetch_env!(:coffee_lab, Endpoint)[:server] do
          raise "Production must use the web front-door listener, not a direct Phoenix server"
        end

        if Application.get_env(:coffee_lab, :web_listener_enabled, false) do
          port = Application.fetch_env!(:coffee_lab, :web_listener_port)

          ip = if match?({:cloud, _, _, _}, access), do: {0, 0, 0, 0}, else: {127, 0, 0, 1}

          [
            Supervisor.child_spec(
              {Bandit, plug: {__MODULE__, :front_door}, ip: ip, port: port},
              id: CoffeeLabWeb.OwnerAccess.Listener
            )
          ]
        else
          []
        end
    end
  end

  @impl Plug
  def init(action), do: action

  @impl Plug
  def call(conn, :front_door) do
    if hosted_mcp_request?(conn, mode()) do
      CoffeeLab.MCP.Router.call(conn, CoffeeLab.MCP.Router.init([]))
    else
      case authorize_request(conn, mode()) do
        %Plug.Conn{halted: true} = rejected -> rejected
        authorized -> Endpoint.call(authorized, Endpoint.init([]))
      end
    end
  end

  def call(conn, :require_front_door) do
    if mode() == :development or conn.private[:coffee_lab_web_verified] == verified_scope(mode()),
      do: conn,
      else: forbidden(conn)
  end

  def call(conn, :put_owner_session) do
    case mode() do
      {:cloud, _, _, %{method: :oidc}} = access ->
        if conn.private[:coffee_lab_web_verified] == verified_scope(access) do
          digest = conn.private[:coffee_lab_oidc_session]

          case OwnerSessions.check_activity(digest, oidc_scope(access)) do
            :ok ->
              token = Phoenix.Token.sign(Endpoint, @oidc_salt, {oidc_scope(access), digest})

              conn
              |> put_session(@marker, token)
              |> put_session(:live_socket_id, oidc_socket_id(oidc_scope(access)))

            :error ->
              forbidden(conn)

            {:error, :session_unavailable} ->
              OIDCAccess.session_unavailable(conn)
          end
        else
          forbidden(conn)
        end

      access when elem(access, 0) in [:owner_proxy, :demo, :cloud] ->
        if conn.private[:coffee_lab_web_verified] == verified_scope(access) do
          marker = marker_key(access)

          if valid_marker?(get_session(conn, marker), access) do
            conn
          else
            put_session(conn, marker, issue_marker(access))
          end
        else
          forbidden(conn)
        end

      _ ->
        conn
    end
  end

  defp hosted_mcp_request?(conn, {:cloud, _, _, _}) do
    CoffeeLab.MCP.Listener.cloud_enabled?() and
      conn.request_path in [
        "/mcp",
        "/.well-known/oauth-protected-resource",
        CoffeeLab.MCP.Auth.transport_metadata_path()
      ]
  end

  defp hosted_mcp_request?(_, _), do: false

  @doc false
  def authorize_request(conn, {:cloud, _, _, _} = access) do
    case CloudAccess.authorize(conn, access) do
      %Plug.Conn{halted: true} = rejected -> rejected
      authorized -> put_private(authorized, :coffee_lab_web_verified, verified_scope(access))
    end
  end

  def authorize_request(conn, {:owner_proxy, origin, host, login} = access) do
    if not CoffeeLab.Recipes.public_demo?() and
         loopback?(conn) and conn.scheme == :http and conn.host == host and
         get_req_header(conn, "tailscale-user-login") == [login] and
         get_req_header(conn, "x-forwarded-proto") == ["https"] and
         allowed_origin?(conn, origin) do
      # This satisfies Plug's secure-cookie behavior and Phoenix's canonical
      # URL/CSRF checks without trusting arbitrary forwarded protocol headers.
      conn
      |> Map.merge(%{scheme: :https, port: 443})
      |> put_private(:coffee_lab_web_verified, verified_scope(access))
      |> put_resp_header("strict-transport-security", "max-age=31536000")
      |> put_resp_header("cache-control", "private, no-store")
    else
      forbidden(conn)
    end
  end

  def authorize_request(conn, {:demo, origin, host, port} = access) do
    # Funnel is public and supplies no user identity. Never accept Serve's
    # identity here or route a proxy request to the private owner context.
    if CoffeeLab.Recipes.public_demo?() and not CoffeeLab.Recipes.persistence_available?() and
         loopback?(conn) and conn.scheme == :http and conn.host == host and
         canonical_port?(conn, port) and
         no_identity_headers?(conn) and
         get_req_header(conn, "x-forwarded-proto") == ["https"] and
         allowed_origin?(conn, origin) do
      conn
      |> Map.merge(%{scheme: :https, port: port})
      |> put_private(:coffee_lab_web_verified, verified_scope(access))
      |> put_resp_header("strict-transport-security", "max-age=31536000")
      |> put_resp_header("cache-control", "no-store")
    else
      forbidden(conn)
    end
  end

  def authorize_request(conn, :local) do
    if not CoffeeLab.Recipes.public_demo?() and
         loopback?(conn) and conn.scheme == :http and conn.host in ["127.0.0.1", "localhost"] and
         no_proxy_headers?(conn) and
         allowed_origin?(conn, "http://#{conn.host}:#{conn.port}") do
      put_private(conn, :coffee_lab_web_verified, :local)
    else
      forbidden(conn)
    end
  end

  def authorize_request(conn, _), do: forbidden(conn)

  defp canonical_port?(conn, 443), do: conn.port in [80, 443]
  defp canonical_port?(conn, port), do: conn.port == port

  defp no_identity_headers?(conn) do
    Enum.all?(conn.req_headers, fn {name, _} ->
      not String.starts_with?(name, "tailscale-user-")
    end)
  end

  defp loopback?(conn), do: conn.remote_ip == {127, 0, 0, 1}

  defp no_proxy_headers?(conn) do
    Enum.all?(conn.req_headers, fn {name, _value} ->
      not (name == "forwarded" or String.starts_with?(name, ["x-forwarded-", "tailscale-user-"]))
    end)
  end

  defp allowed_origin?(conn, origin) do
    case get_req_header(conn, "origin") do
      [^origin] ->
        true

      [] ->
        # Ordinary same-origin GET requests need not send Origin. Browsers
        # always send Origin on WebSocket upgrades; require it there.
        conn.method in ["GET", "HEAD"] and get_req_header(conn, "upgrade") == []

      _ ->
        false
    end
  end

  defp forbidden(conn) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> send_resp(403, "Forbidden")
    |> halt()
  end

  # Tokens contain no identifying login or address, only a digest binding the
  # marker to the configured owner/origin, with a dedicated Phoenix.Token salt.
  defp scope({:owner_proxy, origin, _host, login}),
    do: :crypto.hash(:sha256, :erlang.term_to_binary({origin, login}))

  defp scope({:cloud, _, _, %{method: :oidc}} = access), do: oidc_scope(access)

  defp scope({:cloud, origin, _host, digest}),
    do: :crypto.hash(:sha256, :erlang.term_to_binary({:cloud, origin, digest}))

  defp scope({:demo, origin, _host, _port}),
    do: :crypto.hash(:sha256, :erlang.term_to_binary({:demo, origin}))

  def oidc_scope({:cloud, origin, _host, %{method: :oidc} = auth}) do
    :crypto.hash(
      :sha256,
      :erlang.term_to_binary({
        :oidc,
        origin,
        Map.delete(auth, :passkey_status),
        Endpoint.config(:secret_key_base)
      })
    )
  end

  def oidc_enabled?, do: match?({:cloud, _, _, %{method: :oidc}}, mode())

  @doc "Return the verified owner browser session digest for a connected LiveView."
  def oidc_session(session) do
    with {:cloud, _, _, %{method: :oidc} = settings} = access <- mode(),
         token when is_binary(token) <- session[@marker],
         {:ok, digest} <- verified_oidc_digest(token, access) do
      {:ok, settings, oidc_scope(access), digest}
    else
      {:error, :session_unavailable} = error -> error
      _ -> :error
    end
  end

  def disconnect_oidc_sessions(scope),
    do: Endpoint.broadcast(oidc_socket_id(scope), "disconnect", %{})

  def disconnect_oidc_browser(scope, browser_id) do
    Phoenix.PubSub.broadcast(
      CoffeeLab.PubSub,
      browser_topic(scope, browser_id),
      :owner_browser_revoked
    )
  end

  # This topic is private server-side state, not a browser credential or
  # a public identifier. Legacy IDs may have been derived from token hashes.
  defp browser_topic(scope, browser_id) do
    secret = Endpoint.config(:secret_key_base)

    digest =
      :crypto.mac(:hmac, :sha256, secret, :erlang.term_to_binary({:browser, scope, browser_id}))

    "coffee_lab_browser:" <> Base.url_encode64(digest, padding: false)
  end

  defp oidc_socket_id(scope), do: "coffee_lab_owner:" <> Base.url_encode64(scope, padding: false)

  defp marker_key({:demo, _, _, _}), do: @demo_marker
  defp marker_key({:owner_proxy, _, _, _}), do: @marker
  defp marker_key({:cloud, _, _, _}), do: @marker
  defp marker_salt({:demo, _, _, _}), do: @demo_salt
  defp marker_salt({:owner_proxy, _, _, _}), do: @salt
  defp marker_salt({:cloud, _, _, _}), do: @cloud_salt

  defp verified_scope(:local), do: :local
  defp verified_scope(:development), do: :development
  defp verified_scope(access), do: scope(access)

  @doc "Opaque browser storage namespace, not an authentication credential."
  def brew_recovery_scope(slug, revision, revision_identity) do
    binding = {:brew_recovery, recovery_scope(mode()), slug, revision, revision_identity}
    secret = Endpoint.config(:secret_key_base)

    :hmac
    |> :crypto.mac(:sha256, secret, :erlang.term_to_binary(binding))
    |> Base.url_encode64(padding: false)
  end

  # Keep existing pending brew records reachable when migrating cloud login
  # methods. This namespace is not accepted as a browser/session credential.
  defp recovery_scope({:cloud, origin, host, %{recovery_digest: digest}}),
    do: scope({:cloud, origin, host, digest})

  defp recovery_scope(access), do: verified_scope(access)

  @doc false
  def issue_marker(access), do: Phoenix.Token.sign(Endpoint, marker_salt(access), scope(access))

  @doc false
  def valid_marker?(token, {:cloud, _, _, %{method: :oidc}} = access) when is_binary(token) do
    match?({:ok, _digest}, verified_oidc_digest(token, access))
  end

  def valid_marker?(token, access) when is_binary(token) do
    expected = scope(access)

    case Phoenix.Token.verify(Endpoint, marker_salt(access), token, max_age: @max_age) do
      {:ok, ^expected} -> true
      _ -> false
    end
  end

  def valid_marker?(_, _), do: false

  defp verified_oidc_digest(token, access, track_activity \\ false) do
    expected = oidc_scope(access)

    with {:ok, {^expected, digest}} <-
           Phoenix.Token.verify(Endpoint, @oidc_salt, token, max_age: OwnerSessions.lifetime()),
         :ok <-
           if(track_activity,
             do: OwnerSessions.check_activity(digest, expected),
             else: OwnerSessions.check(digest, expected)
           ) do
      {:ok, digest}
    else
      {:error, :session_unavailable} = error -> error
      _ -> :error
    end
  end

  @doc "Capture the initial browser route in the signed LiveView session."
  def owner_live_session(conn), do: %{"owner_retry_path" => OwnerRetryRoute.from_request(conn)}

  def on_mount(:ensure_owner, _params, session, socket) do
    case mode() do
      access when elem(access, 0) in [:owner_proxy, :demo, :cloud] ->
        token = session[marker_key(access)]

        socket =
          Phoenix.LiveView.put_private(
            socket,
            :owner_retry_path,
            OwnerRetryRoute.from_session(session["owner_retry_path"])
          )

        with :ok <- check_marker(token, access),
             {:ok, socket} <- subscribe_browser(socket, token, access) do
          {:cont,
           socket
           |> attach_hook(:owner_event, :handle_event, fn _, _, socket ->
             continuing_owner(socket, token)
           end)
           |> attach_hook(:owner_navigation, :handle_params, fn _, uri, socket ->
             socket
             |> Phoenix.LiveView.put_private(
               :owner_retry_path,
               OwnerRetryRoute.from_navigation(uri)
             )
             |> continuing_owner(token)
           end)}
        else
          :error ->
            {:halt, redirect(socket, to: "/")}

          {:error, :session_unavailable} ->
            {:halt, retry_owner(socket)}
        end

      _ ->
        {:cont, socket}
    end
  end

  defp subscribe_browser(socket, token, {:cloud, _, _, %{method: :oidc}} = access) do
    if Phoenix.LiveView.connected?(socket) do
      scope = oidc_scope(access)

      with {:ok, digest} <- verified_oidc_digest(token, access),
           {:ok, browser_id} <- OwnerSessions.browser_identity(digest, scope),
           :ok <- Phoenix.PubSub.subscribe(CoffeeLab.PubSub, browser_topic(scope, browser_id)),
           # Close the race between reading the identity and subscribing.
           :ok <- OwnerSessions.check(digest, scope) do
        {:ok,
         attach_hook(socket, :browser_revoked, :handle_info, fn
           :owner_browser_revoked, socket -> {:halt, redirect(socket, to: "/auth/signed-out")}
           _, socket -> {:cont, socket}
         end)}
      end
    else
      {:ok, socket}
    end
  end

  defp subscribe_browser(socket, _, _), do: {:ok, socket}

  defp check_marker(token, {:cloud, _, _, %{method: :oidc}} = access) do
    case verified_oidc_digest(token, access, true) do
      {:ok, _digest} -> :ok
      error -> error
    end
  end

  defp check_marker(token, access), do: if(valid_marker?(token, access), do: :ok, else: :error)

  # Revalidate even within a connected LiveView when navigating or mutating.
  # A full browser reload obtains a new marker through the authenticated front
  # door. A changed configuration or expired token can never authorize events.
  defp continuing_owner(socket, token) do
    case mode() do
      access when elem(access, 0) in [:owner_proxy, :demo, :cloud] ->
        case check_marker(token, access) do
          :ok -> {:cont, socket}
          :error -> {:halt, redirect(socket, to: "/")}
          {:error, :session_unavailable} -> {:halt, retry_owner(socket)}
        end

      _ ->
        {:halt, redirect(socket, to: "/")}
    end
  end

  @doc "Reload the protected page after a failed session check, never replay a mutation."
  def retry_owner(socket),
    do: redirect(socket, to: OwnerRetryRoute.from_session(socket.private[:owner_retry_path]))
end
