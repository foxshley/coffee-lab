defmodule CoffeeLabWeb.OwnerRuntimeConfigTest do
  use ExUnit.Case, async: false

  @keys ~w(DATABASE_URL SECRET_KEY_BASE PHX_HOST PHX_SERVER PORT COFFEE_LAB_LAN_IP COFFEE_LAB_WEB_MODE COFFEE_LAB_WEB_ORIGIN COFFEE_LAB_WEB_OWNER_LOGIN COFFEE_LAB_LOCAL_MCP COFFEE_LAB_MCP_PORT COFFEE_LAB_MCP_TOKEN DNS_CLUSTER_QUERY RENDER_EXTERNAL_HOSTNAME COFFEE_LAB_WEB_PASSWORD_SHA256 COFFEE_LAB_CLOUD_MCP COFFEE_LAB_MCP_AUTH_MODE COFFEE_LAB_MCP_RESOURCE COFFEE_LAB_MCP_CLIENT_ID COFFEE_LAB_WEB_AUTH COFFEE_LAB_WEB_OIDC_ISSUER COFFEE_LAB_WEB_OIDC_CLIENT_ID COFFEE_LAB_WEB_OIDC_CLIENT_SECRET COFFEE_LAB_WEB_OIDC_OWNER_SUB COFFEE_LAB_WEB_OIDC_RESET_EMAIL COFFEE_LAB_WEB_OIDC_RESET_CONNECTION COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS)

  setup do
    original = Map.new(@keys, &{&1, System.get_env(&1)})
    Enum.each(@keys, &System.delete_env/1)
    System.put_env("DATABASE_URL", "ecto://fixture@127.0.0.1/fixture")
    System.put_env("SECRET_KEY_BASE", String.duplicate("x", 64))
    System.put_env("PHX_SERVER", "true")

    on_exit(fn ->
      Enum.each(original, fn {key, value} ->
        if value, do: System.put_env(key, value), else: System.delete_env(key)
      end)
    end)
  end

  defp config do
    Config.Reader.read!("config/runtime.exs", env: :prod, target: :host)[:coffee_lab]
  end

  test "production local listener and endpoint cannot bind publicly" do
    assert config()[:web_access] == :local
    assert config()[:web_listener_enabled]
    refute config()[CoffeeLabWeb.Endpoint][:server]
    assert config()[CoffeeLabWeb.Endpoint][:http][:ip] == {127, 0, 0, 1}
    System.put_env("PHX_HOST", "0.0.0.0")
    assert_raise RuntimeError, ~r/loopback/, fn -> config() end
  end

  test "owner proxy requires canonical tailnet origin and exact valid login" do
    System.put_env("COFFEE_LAB_WEB_MODE", "owner_proxy")
    assert_raise RuntimeError, ~r/canonical HTTPS/, fn -> config() end

    for origin <- [
          "http://device.example.ts.net",
          "https://device.example.ts.net/",
          "https://device.example.ts.net:443",
          "https://example.com",
          "https://x.ts.net"
        ] do
      System.put_env("COFFEE_LAB_WEB_ORIGIN", origin)
      assert_raise RuntimeError, ~r/canonical HTTPS/, fn -> config() end
    end

    origin = "https://device.example.ts.net"
    System.put_env("COFFEE_LAB_WEB_ORIGIN", origin)
    assert_raise RuntimeError, ~r/exact Tailscale login/, fn -> config() end
    System.put_env("COFFEE_LAB_WEB_OWNER_LOGIN", "owner@example.invalid,other@example.invalid")
    assert_raise RuntimeError, ~r/exact Tailscale login/, fn -> config() end
    System.put_env("COFFEE_LAB_WEB_OWNER_LOGIN", "owner@example.invalid")
    cfg = config()

    assert cfg[:web_access] ==
             {:owner_proxy, origin, "device.example.ts.net", "owner@example.invalid"}

    assert cfg[CoffeeLabWeb.Endpoint][:url] == [
             host: "device.example.ts.net",
             port: 443,
             scheme: "https"
           ]

    assert cfg[CoffeeLabWeb.Endpoint][:check_origin] == [origin]
    refute cfg[CoffeeLabWeb.Endpoint][:server]
  end

  test "cloud requires owner credentials, canonical host and verified database TLS" do
    System.put_env("COFFEE_LAB_WEB_MODE", "cloud")
    System.put_env("DATABASE_URL", "postgresql://user:pass@db.example.invalid/db?ssl=false")
    assert_raise RuntimeError, ~r/canonical Render/, fn -> config() end

    System.put_env("RENDER_EXTERNAL_HOSTNAME", "coffee-lab-example.onrender.com")
    System.put_env("COFFEE_LAB_WEB_PASSWORD_SHA256", String.duplicate("a", 64))
    cfg = config()
    assert cfg[CoffeeLab.Repo][:ssl] == true
    assert cfg[CoffeeLab.Repo][:channel_binding] == :require
    refute String.contains?(cfg[CoffeeLab.Repo][:url], "?")

    assert cfg[CoffeeLabWeb.Endpoint][:check_origin] == [
             "https://coffee-lab-example.onrender.com"
           ]

    refute cfg[CoffeeLabWeb.Endpoint][:server]

    System.put_env("COFFEE_LAB_LOCAL_MCP", "1")
    assert_raise RuntimeError, ~r/Cloud MCP requires/, fn -> config() end
  end

  test "OIDC web login requires a separate complete HTTPS owner identity configuration" do
    System.put_env("COFFEE_LAB_WEB_MODE", "cloud")
    System.put_env("DATABASE_URL", "postgresql://user:pass@db.example.invalid/db")
    System.put_env("RENDER_EXTERNAL_HOSTNAME", "coffee-lab-example.onrender.com")
    System.put_env("COFFEE_LAB_WEB_PASSWORD_SHA256", String.duplicate("a", 64))
    System.put_env("COFFEE_LAB_WEB_AUTH", "oidc")
    assert_raise RuntimeError, ~r/OIDC web login requires/, fn -> config() end

    System.put_env("COFFEE_LAB_WEB_OIDC_ISSUER", "https://auth.example.invalid/")
    System.put_env("COFFEE_LAB_WEB_OIDC_CLIENT_ID", "fixture-web-client-123456")
    System.put_env("COFFEE_LAB_WEB_OIDC_CLIENT_SECRET", String.duplicate("s", 64))
    System.put_env("COFFEE_LAB_WEB_OIDC_OWNER_SUB", "auth0|exact-owner")

    assert {:cloud, "https://coffee-lab-example.onrender.com", "coffee-lab-example.onrender.com",
            %{method: :oidc, owner_sub: "auth0|exact-owner"}} =
             config()[:web_access]

    assert {:cloud, _, _, auth} = config()[:web_access]
    refute Map.has_key?(auth, :passkey_status)

    System.put_env("COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS", "1")
    assert {:cloud, _, _, %{passkey_status: true}} = config()[:web_access]

    System.put_env("COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS", "invalid")
    assert_raise RuntimeError, ~r/Passkey status must be 0 or 1/, fn -> config() end
    System.delete_env("COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS")

    for issuer <- [
          "http://auth.example.invalid/",
          "https://auth.example.invalid",
          "https://auth.example.invalid/path/",
          "https://user@auth.example.invalid/"
        ] do
      System.put_env("COFFEE_LAB_WEB_OIDC_ISSUER", issuer)
      assert_raise RuntimeError, ~r/OIDC web login requires/, fn -> config() end
    end

    System.put_env("COFFEE_LAB_WEB_OIDC_ISSUER", "https://auth.example.invalid/")
    System.put_env("COFFEE_LAB_MCP_CLIENT_ID", "fixture-web-client-123456")
    assert_raise RuntimeError, ~r/separate client from MCP/, fn -> config() end

    System.put_env("COFFEE_LAB_WEB_AUTH", "basic")
    assert {:cloud, _, _, digest} = config()[:web_access]
    assert digest == String.duplicate("a", 64)
  end

  test "password reset configuration is opt-in and requires a pinned Auth0 database identity" do
    System.put_env(%{
      "COFFEE_LAB_WEB_MODE" => "cloud",
      "DATABASE_URL" => "postgresql://user:pass@db.example.invalid/db",
      "RENDER_EXTERNAL_HOSTNAME" => "coffee-lab-example.onrender.com",
      "COFFEE_LAB_WEB_PASSWORD_SHA256" => String.duplicate("a", 64),
      "COFFEE_LAB_WEB_AUTH" => "oidc",
      "COFFEE_LAB_WEB_OIDC_ISSUER" => "https://auth.example.invalid/",
      "COFFEE_LAB_WEB_OIDC_CLIENT_ID" => "fixture-web-client-123456",
      "COFFEE_LAB_WEB_OIDC_CLIENT_SECRET" => String.duplicate("s", 64),
      "COFFEE_LAB_WEB_OIDC_OWNER_SUB" => "auth0|exact-owner"
    })

    assert {:cloud, _, _, auth} = config()[:web_access]
    refute Map.has_key?(auth, :password_reset)
    System.put_env("COFFEE_LAB_WEB_OIDC_RESET_EMAIL", "owner@example.invalid")
    assert_raise RuntimeError, ~r/Password recovery requires/, fn -> config() end
    System.put_env("COFFEE_LAB_WEB_OIDC_RESET_CONNECTION", "Fixture-Owner")

    assert {:cloud, _, _,
            %{password_reset: %{email: "owner@example.invalid", connection: "Fixture-Owner"}}} =
             config()[:web_access]

    System.put_env("COFFEE_LAB_WEB_OIDC_OWNER_SUB", "google-oauth2|other")
    assert_raise RuntimeError, ~r/Password recovery requires/, fn -> config() end
  end

  test "hosted MCP must explicitly use OAuth for the canonical resource" do
    System.put_env("COFFEE_LAB_WEB_MODE", "cloud")
    System.put_env("DATABASE_URL", "postgresql://user:pass@db.example.invalid/db")
    System.put_env("RENDER_EXTERNAL_HOSTNAME", "coffee-lab-example.onrender.com")
    System.put_env("COFFEE_LAB_WEB_PASSWORD_SHA256", String.duplicate("a", 64))
    refute config()[:cloud_mcp_enabled]

    System.put_env("COFFEE_LAB_CLOUD_MCP", "1")
    assert_raise RuntimeError, ~r/canonical hosted resource/, fn -> config() end
    System.put_env("COFFEE_LAB_MCP_AUTH_MODE", "oauth")
    System.put_env("COFFEE_LAB_MCP_RESOURCE", "https://coffee-lab-example.onrender.com/mcp")
    assert config()[:cloud_mcp_enabled]

    System.put_env("COFFEE_LAB_WEB_MODE", "local")
    assert_raise RuntimeError, ~r/requires cloud web mode/, fn -> config() end
  end

  test "demo is explicitly no-DB/no-MCP and only allows supported Funnel origins" do
    System.delete_env("DATABASE_URL")
    System.put_env("COFFEE_LAB_WEB_MODE", "demo")

    for tls_port <- ["", ":8443", ":10000"] do
      origin = "https://device.example.ts.net" <> tls_port
      System.put_env("COFFEE_LAB_WEB_ORIGIN", origin)
      cfg = config()

      expected_port =
        if tls_port == "", do: 443, else: String.to_integer(String.trim_leading(tls_port, ":"))

      assert cfg[:public_demo] == true
      assert cfg[:start_repo] == false
      assert cfg[:local_mcp_enabled] == false
      assert cfg[:mcp_dev_token_allowed] == false
      assert cfg[CoffeeLab.Repo] == nil
      assert cfg[:web_access] == {:demo, origin, "device.example.ts.net", expected_port}
      assert cfg[CoffeeLabWeb.Endpoint][:check_origin] == [origin]
      assert cfg[CoffeeLabWeb.Endpoint][:http][:ip] == {127, 0, 0, 1}
      refute cfg[CoffeeLabWeb.Endpoint][:server]
    end

    for bad_origin <- [
          "https://device.example.ts.net:1234",
          "https://device.example.ts.net:443",
          "http://device.example.ts.net:8443",
          "https://device.example.ts.net:8443/"
        ] do
      System.put_env("COFFEE_LAB_WEB_ORIGIN", bad_origin)
      assert_raise RuntimeError, ~r/canonical HTTPS/, fn -> config() end
    end
  end

  test "demo refuses inherited owner environment or any MCP setting" do
    System.delete_env("DATABASE_URL")
    System.put_env("COFFEE_LAB_WEB_MODE", "demo")
    System.put_env("COFFEE_LAB_WEB_ORIGIN", "https://device.example.ts.net:8443")

    for key <-
          ~w(DATABASE_URL COFFEE_LAB_WEB_OWNER_LOGIN COFFEE_LAB_LOCAL_MCP COFFEE_LAB_MCP_TOKEN COFFEE_LAB_MCP_PORT COFFEE_LAB_WEB_OIDC_CLIENT_SECRET COFFEE_LAB_WEB_AUTH COFFEE_LAB_WEB_PASSWORD_SHA256 DNS_CLUSTER_QUERY PHX_HOST) do
      System.put_env(key, "fixture-only")
      assert_raise RuntimeError, ~r/must not receive/, fn -> config() end
      System.delete_env(key)
    end
  end
end
