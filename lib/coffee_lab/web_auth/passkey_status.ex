defmodule CoffeeLab.WebAuth.PasskeyStatus do
  @moduledoc "Read a minimal passkey enrollment summary through the owner's delegated API token."

  alias Assent.HTTPAdapter
  alias Assent.HTTPAdapter.HTTPRequest

  @scope "read:me:authentication_methods"
  @max_methods 20

  def enabled?(%{passkey_status: true}), do: true
  def enabled?(_), do: false

  # The caller has already validated the exact owner's ID token and bound the
  # authorization flow to the existing browser session. Never persist tokens or
  # raw credentials. Only the count and minimal display metadata are returned.
  def fetch(settings, token) do
    with true <- enabled?(settings),
         {:ok, access_token} <- bearer_token(token),
         {:ok, %{status: 200, body: %{"authentication_methods" => methods}}} <-
           get_methods(settings.issuer, access_token),
         {:ok, summaries} <- summarize_methods(methods) do
      {:ok, length(summaries), summaries}
    else
      _ -> :unavailable
    end
  rescue
    _ -> :unavailable
  end

  defp bearer_token(%{"access_token" => value, "token_type" => type} = token)
       when is_binary(value) and byte_size(value) in 1..16_384 and is_binary(type) do
    # RFC 6749 allows omitting scope when it is unchanged from the request.
    # Do not use a token returned with an explicitly different scope.
    scope = Map.get(token, "scope", @scope)

    if String.downcase(type) == "bearer" and is_binary(scope) and
         valid_scope?(scope) and
         Regex.match?(~r/\A[A-Za-z0-9._~+\/=\-]+\z/, value) do
      {:ok, value}
    else
      :error
    end
  end

  defp bearer_token(_), do: :error

  defp valid_scope?(scope) do
    scopes = scope |> String.split() |> MapSet.new()
    MapSet.member?(scopes, @scope) and MapSet.subset?(scopes, MapSet.new([@scope, "openid"]))
  end

  defp get_methods(issuer, token) do
    request = %HTTPRequest{
      method: :get,
      url: issuer <> "me/v1/authentication-methods?type=passkey",
      headers: [{"authorization", "Bearer " <> token}, {"accept", "application/json"}]
    }

    adapter =
      Application.get_env(
        :coffee_lab,
        :web_oidc_http_adapter,
        {Assent.HTTPAdapter.Httpc, autoredirect: false, connect_timeout: 5_000, timeout: 10_000}
      )

    HTTPAdapter.request(request, http_adapter: adapter, json_library: Jason)
  end

  # Auth0's documented list is bounded to 20 enrolled authentication methods.
  # Primary passkeys can legitimately omit the MFA-style confirmed attribute.
  # A malformed or unexpected response is not proof that no passkeys exist.
  defp summarize_methods(methods) when is_list(methods) and length(methods) <= @max_methods do
    Enum.reduce_while(methods, {:ok, [], MapSet.new()}, fn method, {:ok, summaries, seen} ->
      case classify(method) do
        {:ok, id, enrolled?} ->
          if MapSet.member?(seen, id) do
            {:halt, :error}
          else
            next = if enrolled?, do: [summary(method) | summaries], else: summaries
            {:cont, {:ok, next, MapSet.put(seen, id)}}
          end

        :error ->
          {:halt, :error}
      end
    end)
    |> case do
      {:ok, summaries, _seen} -> {:ok, Enum.reverse(summaries)}
      :error -> :error
    end
  end

  defp summarize_methods(_), do: :error

  # The provider documents creation time and backup eligibility. Keep only the
  # calendar date and known eligibility value, never the device's user agent,
  # raw identity, credential IDs, public key or user handle.
  defp summary(method) do
    %{}
    |> put_summary("created_on", created_on(method["created_at"]))
    |> put_summary("device_type", device_type(method["credential_device_type"]))
  end

  defp created_on(value) when is_binary(value) and byte_size(value) <= 64 do
    case DateTime.from_iso8601(value) do
      {:ok, date_time, _offset} -> date_time |> DateTime.to_date() |> Date.to_iso8601()
      _ -> nil
    end
  end

  defp created_on(_), do: nil

  defp device_type(value) when value in ["single_device", "multi_device"], do: value
  defp device_type(_), do: nil

  defp put_summary(summary, _key, nil), do: summary
  defp put_summary(summary, key, value), do: Map.put(summary, key, value)

  defp classify(%{"id" => "passkey|" <> id, "type" => "passkey", "usage" => usage} = method)
       when byte_size(id) in 1..256 and is_list(usage) do
    confirmed = Map.get(method, "confirmed", true)

    if is_boolean(confirmed) and "primary" in usage and Enum.all?(usage, &is_binary/1) do
      {:ok, id, confirmed}
    else
      :error
    end
  end

  defp classify(_), do: :error
end
