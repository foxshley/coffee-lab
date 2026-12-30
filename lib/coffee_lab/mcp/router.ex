defmodule CoffeeLab.MCP.Router do
  @moduledoc false
  use Plug.Router

  alias Anubis.Server.{Authorization, Supervisor}
  alias CoffeeLab.MCP.Auth

  plug :guard_request
  plug :match
  plug :dispatch

  forward "/mcp",
    to: Anubis.Server.Transport.StreamableHTTP.Plug,
    init_opts: [server: CoffeeLab.MCP.Server]

  match _ do
    send_resp(conn, 404, "Not found")
  end

  defp guard_request(conn, _opts) do
    config = Supervisor.get_authorization_config(CoffeeLab.MCP.Server)

    cond do
      not trusted_transport?(conn) ->
        conn |> send_resp(403, "Forbidden transport") |> halt()

      get_req_header(conn, "origin") != [] ->
        conn |> send_resp(403, "Browser origins are not accepted") |> halt()

      is_nil(config) ->
        conn |> send_resp(503, "MCP unavailable") |> halt()

      conn.method == "GET" and
          conn.request_path in [
            "/.well-known/oauth-protected-resource",
            Auth.transport_metadata_path(),
            Auth.metadata_path(config.resource)
          ] ->
        # RFC 9728 discovery. No secret material in the response.
        conn
        |> put_resp_content_type("application/json")
        |> send_resp(200, Jason.encode!(Authorization.build_resource_metadata(config)))
        |> halt()

      conn.request_path != "/mcp" ->
        conn |> send_resp(404, "Not found") |> halt()

      true ->
        authorize(conn, config)
    end
  end

  # A cloud request still needs a signed owner token. Proxy headers only
  # establish the transport and never authenticate a caller or grant scopes.
  @doc false
  def trusted_transport?(conn) do
    case CoffeeLabWeb.OwnerAccess.mode() do
      {:cloud, _origin, host, _digest} ->
        CoffeeLab.MCP.Listener.cloud_enabled?() and conn.host == host and
          get_req_header(conn, "x-forwarded-proto") == ["https"]

      _ ->
        conn.remote_ip == {127, 0, 0, 1} and conn.host in ["127.0.0.1", "localhost"]
    end
  end

  defp authorize(conn, config) do
    {validator, _} = config.validator

    with ["Bearer " <> token] <- get_req_header(conn, "authorization"),
         {:ok, raw} <- validator.validate_token(token, config),
         claims = Authorization.normalize_claims(raw),
         :ok <- Authorization.validate_expiry(claims),
         :ok <- Authorization.validate_audience(claims, config) do
      # Anubis revalidates the bearer in its transport, attaches auth to every
      # request frame, and enforces component scopes independently.
      if conn.method == "POST", do: authorize_post(conn, claims), else: conn
    else
      _ ->
        conn
        |> put_resp_header("www-authenticate", bearer_challenge("invalid_token"))
        |> send_resp(401, "Unauthorized")
        |> halt()
    end
  end

  defp authorize_post(conn, claims) do
    # Bounded single JSON-RPC message; pass parsed body through to Anubis.
    case read_body(conn, length: 262_144, read_length: 262_144, read_timeout: 5_000) do
      {:ok, body, conn} ->
        case Jason.decode(body) do
          {:ok, %{} = request} ->
            required =
              case request do
                %{"method" => "tools/call", "params" => %{"name" => name}} ->
                  Auth.required_scope(name)

                _ ->
                  nil
              end

            if required && required not in claims.scopes do
              conn
              |> put_resp_header(
                "www-authenticate",
                bearer_challenge("insufficient_scope") <> ", scope=\"#{required}\""
              )
              |> send_resp(403, "Insufficient scope")
              |> halt()
            else
              %{conn | body_params: request}
            end

          _ ->
            conn |> send_resp(400, "Invalid JSON-RPC message") |> halt()
        end

      {:more, _, conn} ->
        conn |> send_resp(413, "MCP request too large") |> halt()

      {:error, _} ->
        conn |> send_resp(400, "Invalid request body") |> halt()
    end
  end

  defp bearer_challenge(error) do
    ~s(Bearer realm="mcp", error="#{error}", resource_metadata="#{Auth.transport_metadata_url()}")
  end
end
