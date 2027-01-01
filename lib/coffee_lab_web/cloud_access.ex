defmodule CoffeeLabWeb.CloudAccess do
  @moduledoc """
  Authenticates the owner at Render's HTTPS entry point before Phoenix
  receives HTTP requests or WebSocket upgrades.
  """

  import Plug.Conn
  alias CoffeeLabWeb.{OIDCAccess, OwnerAccess}

  @cookie "__Host-coffee_lab_cloud"
  @max_age 8 * 60 * 60

  def authorize(%Plug.Conn{method: "GET", request_path: "/_health"} = conn, _) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> send_resp(200, "OK")
    |> halt()
  end

  def authorize(conn, {:cloud, origin, host, _auth} = access) do
    # Render terminates TLS and forwards HTTP to the container. The canonical
    # host and Origin check protect browser requests, not the owner's identity.
    if not CoffeeLab.Recipes.public_demo?() and conn.host == host and
         get_req_header(conn, "x-forwarded-proto") == ["https"] and
         allowed_origin?(conn, origin) do
      conn
      |> Map.merge(%{scheme: :https, port: 443})
      |> put_resp_header("strict-transport-security", "max-age=31536000")
      |> put_resp_header("cache-control", "private, no-store")
      |> authenticate(access)
    else
      conn
      |> put_resp_header("cache-control", "no-store")
      |> send_resp(403, "Forbidden")
      |> halt()
    end
  end

  defp authenticate(conn, {:cloud, _, _, %{method: :oidc}} = access),
    do: OIDCAccess.authorize(conn, access)

  defp authenticate(conn, {:cloud, _, _, digest} = access) do
    conn = fetch_cookies(conn)

    cond do
      OwnerAccess.valid_marker?(conn.req_cookies[@cookie], access) ->
        delete_req_header(conn, "authorization")

      valid_credentials?(conn, digest) ->
        # An authenticated GET establishes a cookie so WebSocket clients need
        # not repeat the Basic credentials on their upgrade request.
        conn
        |> put_resp_cookie(@cookie, OwnerAccess.issue_marker(access),
          secure: true,
          http_only: true,
          same_site: "Strict",
          path: "/",
          max_age: @max_age
        )
        |> delete_req_header("authorization")

      true ->
        conn
        |> Plug.BasicAuth.request_basic_auth(realm: "Coffee Lab")
        |> send_resp()
        |> halt()
    end
  end

  defp valid_credentials?(conn, digest) do
    with {username, password} <- Plug.BasicAuth.parse_basic_auth(conn),
         true <- username == "owner",
         true <- byte_size(password) in 32..256 do
      actual = :crypto.hash(:sha256, password) |> Base.encode16(case: :lower)
      Plug.Crypto.secure_compare(actual, digest)
    else
      _ -> false
    end
  end

  defp allowed_origin?(conn, origin) do
    case get_req_header(conn, "origin") do
      [^origin] -> true
      [] -> conn.method in ["GET", "HEAD"] and get_req_header(conn, "upgrade") == []
      _ -> false
    end
  end
end
