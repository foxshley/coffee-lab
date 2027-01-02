defmodule CoffeeLabWeb.AccountController do
  @moduledoc "Native CSRF-protected account actions behind the OIDC front door."
  use CoffeeLabWeb, :controller

  alias CoffeeLab.WebAuth.{OwnerSessions, PasskeyStatus, PasswordReset}
  alias CoffeeLabWeb.{OIDCAccess, OwnerAccess, OwnerBrowserReference}

  def verify(conn, _params) do
    case authorized(conn) do
      {:ok, access, _settings, _scope, _digest} -> OIDCAccess.reauthenticate(conn, access)
      :error -> unavailable(conn)
      {:error, :session_unavailable} -> OIDCAccess.session_unavailable(conn)
    end
  end

  def passkey_status(conn, _params) do
    with {:ok, access, settings, _scope, _digest} <- authorized(conn),
         true <- PasskeyStatus.enabled?(settings) do
      OIDCAccess.check_passkeys(conn, access)
    else
      {:error, :session_unavailable} -> OIDCAccess.session_unavailable(conn)
      _ -> unavailable(conn)
    end
  end

  def password_reset(conn, _params) do
    case authorized(conn) do
      {:ok, _access, settings, scope, digest} ->
        case PasswordReset.request(settings, digest, scope) do
          :ok ->
            signed_out(conn, scope, "/auth/reset-requested")

          {:error, :session_unavailable} ->
            OIDCAccess.session_unavailable(conn)

          {:error, reason} ->
            conn
            |> put_flash(:error, reset_error(reason))
            |> account_redirect()
        end

      :error ->
        unavailable(conn)

      {:error, :session_unavailable} ->
        OIDCAccess.session_unavailable(conn)
    end
  end

  def sign_out_browser(conn, %{"browser_reference" => reference}) do
    with {:ok, _access, _settings, scope, digest} <- authorized(conn),
         {:ok, target} <- OwnerBrowserReference.resolve(reference, scope, digest),
         {:ok, :ok} <- OwnerSessions.revoke_other_browser(digest, scope, target) do
      OwnerAccess.disconnect_oidc_browser(scope, target)

      conn
      |> put_flash(:info, "Browser signed out.")
      |> account_redirect()
    else
      {:error, :session_unavailable} ->
        OIDCAccess.session_unavailable(conn)

      {:error, :expired} ->
        conn
        |> put_flash(:error, "Session list expired. Try again.")
        |> account_redirect()

      {:error, :target_not_active} ->
        conn
        |> put_flash(:error, "That browser session is no longer active.")
        |> account_redirect()

      _ ->
        unavailable(conn)
    end
  end

  def sign_out_browser(conn, _params), do: unavailable(conn)

  def sign_out_all(conn, _params) do
    with {:ok, _access, _settings, scope, digest} <- authorized(conn),
         :ok <- OwnerSessions.revoke_all(digest, scope) do
      signed_out(conn, scope, "/auth/signed-out")
    else
      {:error, :session_unavailable} -> OIDCAccess.session_unavailable(conn)
      _ -> unavailable(conn)
    end
  end

  defp authorized(conn) do
    with {:cloud, _, _, %{method: :oidc} = settings} = access <- OwnerAccess.mode(),
         digest when is_binary(digest) <- conn.private[:coffee_lab_oidc_session],
         scope = OwnerAccess.oidc_scope(access),
         :ok <- OwnerSessions.check(digest, scope) do
      {:ok, access, settings, scope, digest}
    else
      {:error, :session_unavailable} = error -> error
      _ -> :error
    end
  end

  defp signed_out(conn, scope, path) do
    OwnerAccess.disconnect_oidc_sessions(scope)

    conn
    |> OIDCAccess.clear_browser_session()
    |> configure_session(drop: true)
    |> put_status(:see_other)
    |> redirect(to: path)
  end

  defp account_redirect(conn), do: conn |> put_status(:see_other) |> redirect(to: ~p"/account")

  defp unavailable(conn), do: send_resp(conn, 403, "Account action unavailable.")

  defp reset_error(:reauthentication_required),
    do: "Verify your identity before requesting a reset."

  defp reset_error(:rate_limited), do: "A reset was recently requested. Try again in 15 minutes."
  defp reset_error(:disabled), do: "Password recovery isn't enabled here."

  defp reset_error(:revocation_failed),
    do: "Recovery was requested, but session cleanup failed. Sign out all browsers from Account."

  defp reset_error(_),
    do: "Password recovery is temporarily unavailable. Try again in 15 minutes."
end
