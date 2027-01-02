defmodule CoffeeLab.WebAuth.PasskeyStatusTest do
  use ExUnit.Case, async: false

  alias Assent.HTTPAdapter.HTTPResponse
  alias CoffeeLab.WebAuth.PasskeyStatus

  @settings %{passkey_status: true, issuer: "https://auth.example.invalid/"}
  @scope "read:me:authentication_methods"
  @token %{
    "access_token" => "fixture-bearer-token",
    "token_type" => "Bearer",
    "scope" => "openid " <> @scope
  }

  defmodule Provider do
    @behaviour Assent.HTTPAdapter

    def request(
          :get,
          "https://auth.example.invalid/me/v1/authentication-methods?type=passkey" = url,
          nil,
          headers,
          _options
        ) do
      Process.put(:requested, {url, headers})

      case Process.get(:response, {200, %{"authentication_methods" => []}}) do
        {status, body} ->
          {:ok,
           %HTTPResponse{
             status: status,
             headers: [{"content-type", "application/json"}],
             body: Jason.encode!(body)
           }}

        :timeout ->
          {:error, :timeout}
      end
    end

    def request(_, _, _, _, _), do: {:error, :unexpected_endpoint}
  end

  setup do
    previous = Application.get_env(:coffee_lab, :web_oidc_http_adapter)
    Application.put_env(:coffee_lab, :web_oidc_http_adapter, Provider)

    on_exit(fn ->
      if previous do
        Application.put_env(:coffee_lab, :web_oidc_http_adapter, previous)
      else
        Application.delete_env(:coffee_lab, :web_oidc_http_adapter)
      end
    end)
  end

  defp entry(id) do
    %{
      "id" => "passkey|" <> id,
      "type" => "passkey",
      "usage" => ["primary"],
      "created_at" => "2026-12-01T10:00:00Z",
      "public_key" => "fixture-never-retained"
    }
  end

  defp methods(entries), do: Process.put(:response, {200, %{"authentication_methods" => entries}})

  test "lists only passkeys and counts confirmed primary passkeys with or without confirmed field" do
    methods([entry("first"), Map.put(entry("second"), "confirmed", true)])

    assert PasskeyStatus.fetch(@settings, @token) ==
             {:ok, 2, [%{"created_on" => "2026-12-01"}, %{"created_on" => "2026-12-01"}]}

    assert {"https://auth.example.invalid/me/v1/authentication-methods?type=passkey", headers} =
             Process.get(:requested)

    assert {"authorization", "Bearer fixture-bearer-token"} in headers
    assert {"accept", "application/json"} in headers

    methods([Map.put(entry("unconfirmed"), "confirmed", false)])
    assert PasskeyStatus.fetch(@settings, @token) == {:ok, 0, []}

    methods([])
    assert PasskeyStatus.fetch(@settings, @token) == {:ok, 0, []}
  end

  test "retains only bounded, provider-documented summary fields" do
    methods([
      Map.merge(entry("first"), %{
        "credential_device_type" => "single_device",
        "user_agent" => "private browser details",
        "key_id" => "private key ID",
        "name" => "untrusted name"
      }),
      Map.merge(entry("second"), %{
        "created_at" => "malformed",
        "credential_device_type" => "other type"
      })
    ])

    assert PasskeyStatus.fetch(@settings, @token) ==
             {:ok, 2, [%{"created_on" => "2026-12-01", "device_type" => "single_device"}, %{}]}
  end

  test "rejects malformed, duplicate, unsupported and overlong lists instead of guessing zero" do
    for entries <- [
          nil,
          %{},
          [nil],
          [%{"type" => "passkey", "usage" => ["primary"]}],
          [Map.put(entry("bad-type"), "type", "webauthn-platform")],
          [Map.put(entry("bad-usage"), "usage", ["secondary"])],
          [Map.put(entry("bad-usage-entry"), "usage", ["primary", 1])],
          [Map.put(entry("bad-confirmation"), "confirmed", "true")],
          [entry("duplicate"), entry("duplicate")],
          Enum.map(1..21, &entry(Integer.to_string(&1)))
        ] do
      methods(entries)
      assert PasskeyStatus.fetch(@settings, @token) == :unavailable
    end

    Process.put(:response, {200, %{"unexpected" => []}})
    assert PasskeyStatus.fetch(@settings, @token) == :unavailable
  end

  test "provider errors and redirects never produce a successful status" do
    for status <- [302, 400, 401, 403, 429, 500, 503] do
      Process.put(:response, {status, %{"authentication_methods" => []}})
      assert PasskeyStatus.fetch(@settings, @token) == :unavailable
    end

    Process.put(:response, :timeout)
    assert PasskeyStatus.fetch(@settings, @token) == :unavailable
  end

  test "disabled feature and explicitly invalid token scopes cannot contact the provider" do
    for token <- [
          %{},
          Map.put(@token, "scope", "openid"),
          Map.put(@token, "scope", @scope <> " delete:me:authentication_methods"),
          Map.put(@token, "scope", nil),
          Map.put(@token, "token_type", "DPoP"),
          Map.put(@token, "access_token", "header\r\ninjection"),
          Map.put(@token, "access_token", String.duplicate("x", 16_385))
        ] do
      assert PasskeyStatus.fetch(@settings, token) == :unavailable
      refute Process.get(:requested)
    end

    assert PasskeyStatus.fetch(Map.delete(@settings, :passkey_status), @token) == :unavailable
    refute Process.get(:requested)

    # RFC 6749 permits the provider to omit scope when unchanged.
    assert PasskeyStatus.fetch(@settings, Map.delete(@token, "scope")) == {:ok, 0, []}
  end
end
