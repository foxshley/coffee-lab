defmodule CoffeeLabWeb.AccountLive do
  @moduledoc "Owner session and provider-backed sign-in actions."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.WebAuth.{OwnerSessions, PasskeyStatus, PasswordReset}
  alias CoffeeLabWeb.OwnerAccess

  @impl true
  def mount(_params, session, socket) do
    case OwnerAccess.oidc_session(session) do
      {:ok, settings, scope, digest} ->
        enabled = PasswordReset.enabled?(settings)

        {:ok,
         assign(socket,
           page_title: "Account",
           reset_enabled: enabled,
           reset_ready: enabled and OwnerSessions.reset_authorized?(digest, scope),
           passkey_status_enabled: PasskeyStatus.enabled?(settings),
           passkey_status:
             if(PasskeyStatus.enabled?(settings),
               do: OwnerSessions.passkey_status(digest, scope),
               else: :unknown
             )
         )}

      :error ->
        {:ok, redirect(socket, to: ~p"/brew")}

      {:error, :session_unavailable} ->
        {:ok, OwnerAccess.retry_owner(socket)}
    end
  end

  defp passkey_summary({:checked, 0, _}), do: "No passkeys registered."
  defp passkey_summary({:checked, 1, _}), do: "1 passkey registered."
  defp passkey_summary({:checked, count, _}), do: "#{count} passkeys registered."
  defp passkey_summary({:unavailable, _}), do: "Passkey status unavailable."
  defp passkey_summary(:unknown), do: "Passkey status not checked."

  defp passkey_checked_at({:checked, _, checked_at}), do: checked_at
  defp passkey_checked_at({:unavailable, checked_at}), do: checked_at
  defp passkey_checked_at(:unknown), do: nil
end
