import Config

# config/runtime.exs is executed for all environments, including
# during releases. It is executed after compilation and before the
# system starts, so it is typically used to load production configuration
# and secrets from environment variables or elsewhere. Do not define
# any compile-time configuration in here, as it won't be applied.
# The block below contains prod specific runtime configuration.

# ## Using releases
#
# If you use `mix release`, you need to explicitly enable the server
# by passing the PHX_SERVER=true when you start it:
#
#     PHX_SERVER=true bin/coffee_lab start
#
# Alternatively, you can use `mix phx.gen.release` to generate a `bin/server`
# script that automatically sets the env var above.
if System.get_env("PHX_SERVER") do
  config :coffee_lab, CoffeeLabWeb.Endpoint, server: true
end

config :coffee_lab, CoffeeLabWeb.Endpoint,
  http: [port: String.to_integer(System.get_env("PORT", "4000"))]

if config_env() in [:dev, :test] do
  config :coffee_lab, CoffeeLabWeb.Endpoint,
    secret_key_base: Base.encode64(:crypto.strong_rand_bytes(64))

  if System.get_env("COFFEE_LAB_NO_DB") == "1" do
    config :coffee_lab, :start_repo, false
  else
    password =
      case config_env() do
        :dev ->
          path = Path.expand("../.env.db-password", __DIR__)

          case File.lstat(path) do
            {:ok, %{type: :regular, mode: mode}} when Bitwise.band(mode, 0o077) == 0 ->
              File.read!(path) |> String.trim()

            _ ->
              raise "Create the private local database password with python3 scripts/init_local_credentials.py"
          end

        :test ->
          System.get_env("COFFEE_LAB_TEST_DB_PASSWORD") ||
            raise "Set COFFEE_LAB_TEST_DB_PASSWORD for the disposable test database"
      end

    unless byte_size(password) >= 32 do
      raise "Database passwords must contain at least 32 bytes"
    end

    config :coffee_lab, CoffeeLab.Repo, password: password
  end
end

if System.get_env("COFFEE_LAB_LOCAL_MCP") == "1" do
  config :coffee_lab, :local_mcp_enabled, true
  config :coffee_lab, :mcp_dev_token_allowed, config_env() in [:dev, :test]
end

# Explicit temporary LAN preview: fixture-only; never enable MCP or debug routes.
if lan_ip = System.get_env("COFFEE_LAB_LAN_IP") do
  unless config_env() == :dev and System.get_env("COFFEE_LAB_NO_DB") == "1" and
           System.get_env("COFFEE_LAB_LOCAL_MCP") != "1" do
    raise "LAN preview requires dev fixture-only mode with MCP disabled"
  end

  ip =
    case :inet.parse_ipv4_address(String.to_charlist(lan_ip)) do
      {:ok, {10, _, _, _} = ip} -> ip
      {:ok, {192, 168, _, _} = ip} -> ip
      {:ok, {172, b, _, _} = ip} when b in 16..31 -> ip
      _ -> raise "LAN preview requires a private IPv4 address"
    end

  port = String.to_integer(System.get_env("PORT", "4100"))

  config :coffee_lab, CoffeeLabWeb.Endpoint,
    http: [ip: ip, port: port],
    url: [host: lan_ip, port: port, scheme: "http"],
    check_origin: ["http://#{lan_ip}:#{port}"],
    secret_key_base: Base.encode64(:crypto.strong_rand_bytes(64))
end

if config_env() == :dev do
  # Reload browser tabs when matching files change.
  config :coffee_lab, CoffeeLabWeb.Endpoint,
    live_reload: [
      web_console_logger: true,
      patterns: [
        # Static assets, except user uploads
        ~r"priv/static/(?!uploads/).*\.(js|css|png|jpeg|jpg|gif|svg)$"E,
        # Gettext translations
        ~r"priv/gettext/.*\.po$"E,
        # Router, Controllers, LiveViews and LiveComponents
        ~r"lib/coffee_lab_web/router\.ex$"E,
        ~r"lib/coffee_lab_web/(controllers|live|components)/.*\.(ex|heex)$"E
      ]
    ]
end

if config_env() != :prod and System.get_env("COFFEE_LAB_WEB_MODE") == "demo" do
  raise "Public demo mode requires a production release"
end

if config_env() == :prod do
  web_mode = System.get_env("COFFEE_LAB_WEB_MODE", "local")
  cloud_mcp = System.get_env("COFFEE_LAB_CLOUD_MCP") == "1"

  if cloud_mcp and web_mode != "cloud", do: raise("Cloud MCP requires cloud web mode")
  config :coffee_lab, :cloud_mcp_enabled, cloud_mcp

  if web_mode == "demo" do
    # A separate public BEAM never receives private storage, MCP, owner or
    # cluster configuration. Refuse inherited owner-service settings.
    forbidden =
      Enum.any?(System.get_env(), fn {key, _} ->
        key in [
          "DATABASE_URL",
          "COFFEE_LAB_WEB_OWNER_LOGIN",
          "COFFEE_LAB_LOCAL_MCP",
          "COFFEE_LAB_CLOUD_MCP",
          "DNS_CLUSTER_QUERY",
          "PHX_HOST"
        ] or String.starts_with?(key, ["COFFEE_LAB_MCP_", "COFFEE_LAB_WEB_OIDC_"]) or
          key in ["COFFEE_LAB_WEB_AUTH", "COFFEE_LAB_WEB_PASSWORD_SHA256"]
      end)

    if forbidden,
      do: raise("Public demo mode must not receive database, owner, MCP or cluster settings")

    config :coffee_lab,
      start_repo: false,
      local_mcp_enabled: false,
      mcp_dev_token_allowed: false,
      public_demo: true
  else
    database_url =
      System.get_env("DATABASE_URL") ||
        raise """
        environment variable DATABASE_URL is missing.
        Set a PostgreSQL URL with credentials in the private runtime environment.
        """

    maybe_ipv6 = if System.get_env("ECTO_IPV6") in ~w(true 1), do: [:inet6], else: []

    repo_options =
      if web_mode == "cloud" do
        # Never allow connection-string options to override verified TLS.
        uri = URI.parse(database_url)

        unless uri.scheme in ["postgres", "postgresql"] and
                 is_binary(uri.host) and is_binary(uri.userinfo) and
                 is_binary(uri.path) and uri.path != "/" and is_nil(uri.fragment) do
          raise "Cloud mode requires a PostgreSQL connection URL"
        end

        [url: URI.to_string(%{uri | query: nil}), ssl: true, channel_binding: :require]
      else
        [url: database_url]
      end

    config :coffee_lab,
           CoffeeLab.Repo,
           repo_options ++
             [
               pool_size: String.to_integer(System.get_env("POOL_SIZE") || "10"),
               socket_options: maybe_ipv6
             ]
  end

  # The secret key base is used to sign/encrypt cookies and other secrets.
  # A default value is used in config/dev.exs and config/test.exs but you
  # want to use a different value for prod and you most likely don't want
  # to check this value into version control, so we use an environment
  # variable instead.
  secret_key_base =
    System.get_env("SECRET_KEY_BASE") ||
      raise """
      environment variable SECRET_KEY_BASE is missing.
      You can generate one by calling: mix phx.gen.secret
      """

  port = String.to_integer(System.get_env("PORT", "4000"))
  unless port in 1..65_535, do: raise("PORT must be between 1 and 65535")

  # Canonical .ts.net HTTPS origins only. Port numbers in a canonical origin
  # are included only for non-default allowed TLS ports.
  tailnet_origin! = fn origin, ports ->
    uri = URI.parse(origin)
    labels = String.split(uri.host || "", ".")
    suffix = if uri.port == 443, do: "", else: ":#{uri.port}"

    unless length(labels) >= 4 and Enum.take(labels, -2) == ["ts", "net"] and
             Enum.all?(labels, &Regex.match?(~r/\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z/, &1)) and
             byte_size(uri.host || "") <= 253 and uri.port in ports and
             origin == "https://#{uri.host}#{suffix}" do
      raise "Web proxy mode requires a canonical HTTPS .ts.net origin on an allowed TLS port"
    end

    uri
  end

  {access, url, origins} =
    case web_mode do
      "local" ->
        host = System.get_env("PHX_HOST", "127.0.0.1")

        unless host in ["localhost", "127.0.0.1"] do
          raise "Local web mode requires a loopback PHX_HOST"
        end

        {:local, [host: host, port: port, scheme: "http"],
         ["http://localhost:#{port}", "http://127.0.0.1:#{port}"]}

      "owner_proxy" ->
        origin = System.get_env("COFFEE_LAB_WEB_ORIGIN") || ""
        login = System.get_env("COFFEE_LAB_WEB_OWNER_LOGIN") || ""
        uri = tailnet_origin!.(origin, [443])

        unless byte_size(login) in 1..320 and Regex.match?(~r/\A[!-~]+\z/, login) and
                 not String.contains?(login, ",") do
          raise "Owner proxy mode requires one exact Tailscale login"
        end

        {{:owner_proxy, origin, uri.host, login}, [host: uri.host, port: 443, scheme: "https"],
         [origin]}

      "cloud" ->
        host = System.get_env("RENDER_EXTERNAL_HOSTNAME") || ""
        origin = "https://#{host}"
        digest = System.get_env("COFFEE_LAB_WEB_PASSWORD_SHA256") || ""

        unless Regex.match?(~r/\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com\z/, host) and
                 Regex.match?(~r/\A[0-9a-f]{64}\z/, digest) do
          raise "Cloud mode requires a canonical Render hostname and an owner password hash"
        end

        if System.get_env("COFFEE_LAB_LOCAL_MCP") == "1" do
          raise "Cloud MCP requires separate explicit configuration"
        end

        if cloud_mcp and
             (System.get_env("COFFEE_LAB_MCP_AUTH_MODE") != "oauth" or
                System.get_env("COFFEE_LAB_MCP_RESOURCE") != origin <> "/mcp") do
          raise "Cloud MCP requires OAuth and the canonical hosted resource URL"
        end

        auth =
          case System.get_env("COFFEE_LAB_WEB_AUTH", "basic") do
            "basic" ->
              digest

            "oidc" ->
              issuer = System.get_env("COFFEE_LAB_WEB_OIDC_ISSUER") || ""
              client = System.get_env("COFFEE_LAB_WEB_OIDC_CLIENT_ID") || ""
              secret = System.get_env("COFFEE_LAB_WEB_OIDC_CLIENT_SECRET") || ""
              owner_sub = System.get_env("COFFEE_LAB_WEB_OIDC_OWNER_SUB") || ""

              unless Regex.match?(
                       ~r/\Ahttps:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,}\/\z/,
                       issuer
                     ) and
                       Regex.match?(~r/\A[A-Za-z0-9_-]{16,256}\z/, client) and
                       byte_size(secret) in 32..512 and
                       not Regex.match?(~r/[\s\x00-\x1f]/u, secret) and
                       byte_size(owner_sub) in 1..256 and
                       not Regex.match?(~r/[\s\x00-\x1f]/u, owner_sub) do
                raise "OIDC web login requires a canonical HTTPS issuer, separate client credentials and an exact owner subject"
              end

              if client == System.get_env("COFFEE_LAB_MCP_CLIENT_ID") do
                raise "OIDC web login must use a separate client from MCP"
              end

              auth = %{
                method: :oidc,
                issuer: issuer,
                client_id: client,
                client_secret: secret,
                owner_sub: owner_sub,
                recovery_digest: digest
              }

              auth =
                case System.get_env("COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS", "0") do
                  "0" -> auth
                  "1" -> Map.put(auth, :passkey_status, true)
                  _ -> raise "Passkey status must be 0 or 1"
                end

              reset_email = System.get_env("COFFEE_LAB_WEB_OIDC_RESET_EMAIL")
              reset_connection = System.get_env("COFFEE_LAB_WEB_OIDC_RESET_CONNECTION")

              if is_nil(reset_email) and is_nil(reset_connection) do
                auth
              else
                unless is_binary(reset_email) and byte_size(reset_email) in 3..254 and
                         Regex.match?(~r/\A[!-~]+@[!-~]+\.[!-~]+\z/, reset_email) and
                         length(String.split(reset_email, "@")) == 2 and
                         is_binary(reset_connection) and
                         Regex.match?(~r/\A[A-Za-z0-9_-]{1,128}\z/, reset_connection) and
                         String.starts_with?(owner_sub, "auth0|") do
                  raise "Password recovery requires the pinned owner email and Auth0 database connection"
                end

                Map.put(auth, :password_reset, %{email: reset_email, connection: reset_connection})
              end

            _ ->
              raise "Unknown cloud web authentication mode"
          end

        {{:cloud, origin, host, auth}, [host: host, port: 443, scheme: "https"], [origin]}

      "demo" ->
        origin = System.get_env("COFFEE_LAB_WEB_ORIGIN") || ""
        uri = tailnet_origin!.(origin, [443, 8443, 10000])

        {{:demo, origin, uri.host, uri.port}, [host: uri.host, port: uri.port, scheme: "https"],
         [origin]}

      _ ->
        raise "Unknown COFFEE_LAB_WEB_MODE"
    end

  # Production uses one explicitly supervised local listener in front of
  # Phoenix. Authorize even WebSocket/longpoll upgrades before dispatch.
  config :coffee_lab,
    web_access: access,
    web_listener_enabled: System.get_env("PHX_SERVER") in ["true", "1"],
    web_listener_port: port,
    dns_cluster_query: System.get_env("DNS_CLUSTER_QUERY")

  config :coffee_lab, CoffeeLabWeb.Endpoint,
    server: false,
    url: url,
    check_origin: origins,
    http: [ip: {127, 0, 0, 1}, port: port],
    secret_key_base: secret_key_base
end
