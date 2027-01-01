defmodule CoffeeLab.WebAuth.PasswordReset do
  @moduledoc "Provider-hosted recovery for one pinned Auth0 database account."

  alias Assent.HTTPAdapter
  alias Assent.HTTPAdapter.HTTPRequest
  alias CoffeeLab.WebAuth.OwnerSessions

  @freshness 5 * 60

  def enabled?(%{password_reset: %{email: email, connection: connection}}),
    do: is_binary(email) and is_binary(connection)

  def enabled?(_), do: false

  # The verified ID token must name the configured email as well as the already
  # validated subject. An unverified mailbox is allowed: the reset link itself
  # requires control of that pinned address. No email is retained in the session.
  def authorization_expiry(%{email: email}, %{"email" => claim, "auth_time" => auth_time})
      when is_binary(claim) and is_integer(auth_time) do
    now = System.system_time(:second)

    if String.downcase(claim) == String.downcase(email) and
         auth_time <= now + 30 and auth_time > now - @freshness do
      DateTime.from_unix!(min(now, auth_time) + @freshness)
    end
  end

  def authorization_expiry(_, _), do: nil

  def request(settings, digest, scope) do
    if enabled?(settings) do
      # The limit is keyed by provider and exact subject rather than a session,
      # address, credential or process, so independent browsers share it.
      owner_hash =
        :crypto.hash(:sha256, :erlang.term_to_binary({settings.issuer, settings.owner_sub}))

      with :ok <- OwnerSessions.claim_password_reset(digest, scope, owner_hash),
           :ok <- send_email(settings),
           :ok <- OwnerSessions.revoke_after_password_reset(scope) do
        :ok
      end
    else
      {:error, :disabled}
    end
  end

  defp send_email(settings) do
    %{email: email, connection: connection} = settings.password_reset

    request = %HTTPRequest{
      method: :post,
      url: settings.issuer <> "dbconnections/change_password",
      headers: [{"content-type", "application/json"}],
      body: Jason.encode!(%{client_id: settings.client_id, email: email, connection: connection})
    }

    adapter =
      Application.get_env(
        :coffee_lab,
        :web_oidc_http_adapter,
        {Assent.HTTPAdapter.Httpc, autoredirect: false, connect_timeout: 5_000, timeout: 10_000}
      )

    # Do not log provider bodies or errors: they can contain identity data.
    case HTTPAdapter.request(request, http_adapter: adapter, json_library: Jason) do
      {:ok, %{status: 200}} -> :ok
      _ -> {:error, :provider_unavailable}
    end
  rescue
    _ -> {:error, :provider_unavailable}
  end
end
