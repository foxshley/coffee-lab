defmodule CoffeeLabWeb.AccountLive do
  @moduledoc "Owner session and provider-backed sign-in actions."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.WebAuth.{OwnerSessions, PasskeyStatus, PasswordReset}
  alias CoffeeLabWeb.{OwnerAccess, OwnerBrowserReference}

  @impl true
  def mount(_params, session, socket) do
    case OwnerAccess.oidc_session(session) do
      {:ok, settings, scope, digest} ->
        enabled = PasswordReset.enabled?(settings)
        passkey_enabled = PasskeyStatus.enabled?(settings)

        {passkey_status, refresh_due} =
          if passkey_enabled,
            do: OwnerSessions.passkey_snapshot(digest, scope),
            else: {:unknown, false}

        {:ok,
         assign(socket,
           page_title: "Account",
           reset_enabled: enabled,
           reset_ready: enabled and OwnerSessions.reset_authorized?(digest, scope),
           recovery_email: if(enabled, do: settings.password_reset.email),
           recovery_email_verified:
             if(enabled, do: OwnerSessions.recovery_email_verified(digest, scope)),
           passkey_status_enabled: passkey_enabled,
           passkey_status: passkey_status,
           refresh_passkeys: refresh_due,
           browser_sessions: browser_sessions(digest, scope)
         )}

      :error ->
        {:ok, redirect(socket, to: ~p"/brew")}

      {:error, :session_unavailable} ->
        {:ok, OwnerAccess.retry_owner(socket)}
    end
  end

  defp browser_sessions(digest, scope) do
    case OwnerSessions.list_browsers(digest, scope) do
      {:ok, {browsers, truncated}} ->
        sessions =
          browsers
          |> Enum.with_index(1)
          |> Enum.map(fn {browser, number} ->
            reference =
              unless browser.current, do: OwnerBrowserReference.issue(scope, digest, browser.id)

            browser |> Map.delete(:id) |> Map.merge(%{reference: reference, number: number})
          end)

        {:ok, sessions, truncated}

      _ ->
        :unavailable
    end
  end

  defp browser_label(%{browser: nil, operating_system: nil}), do: "Unknown browser"
  defp browser_label(%{browser: browser, operating_system: nil}), do: browser
  defp browser_label(%{browser: nil, operating_system: os}), do: "Unknown browser · #{os}"
  defp browser_label(%{browser: browser, operating_system: os}), do: "#{browser} · #{os}"

  defp session_time(nil), do: "Unknown"
  defp session_time(%DateTime{} = time), do: Calendar.strftime(time, "%d %b %Y, %H:%M UTC")

  defp passkey_summary({:checked, count, _, _}), do: passkey_count_text(count)
  defp passkey_summary({:stale, _, _, _, _}), do: "Current passkey status unavailable."
  defp passkey_summary({:unavailable, _}), do: "Passkey status unavailable."
  defp passkey_summary(:never_checked), do: "Passkeys have not been checked yet."
  defp passkey_summary(:unknown), do: "Passkey status unavailable."

  defp passkey_count_text(0), do: "No passkeys registered."
  defp passkey_count_text(1), do: "1 passkey registered."
  defp passkey_count_text(count), do: "#{count} passkeys registered."

  defp stale_passkey_count({:stale, count, _, _, _}), do: passkey_count_text(count)
  defp stale_passkey_count(_), do: nil

  defp passkey_verified_at({:checked, _, _, checked_at}), do: checked_at
  defp passkey_verified_at({:stale, _, _, verified_at, _}), do: verified_at
  defp passkey_verified_at(_), do: nil

  defp passkey_attempted_at({:stale, _, _, _, attempted_at}), do: attempted_at
  defp passkey_attempted_at({:unavailable, attempted_at}), do: attempted_at
  defp passkey_attempted_at(_), do: nil

  defp passkey_details({:checked, count, summaries, _}), do: numbered_passkeys(count, summaries)
  defp passkey_details({:stale, count, summaries, _, _}), do: numbered_passkeys(count, summaries)
  defp passkey_details(_), do: []

  defp numbered_passkeys(count, summaries) do
    if Enum.any?(summaries, &(map_size(&1) > 0)) do
      # Count-only records need no invented details. When some details exist,
      # show generic labels for the remaining verified passkeys instead.
      Enum.with_index(summaries ++ List.duplicate(%{}, count - length(summaries)), 1)
    else
      []
    end
  end

  defp device_type("single_device"), do: "Single-device passkey"
  defp device_type("multi_device"), do: "Multi-device passkey"
  defp device_type(_), do: nil

  defp email_verification(true), do: "Verified"
  defp email_verification(false), do: "Not verified"
  defp email_verification(nil), do: "Verification status unavailable"
end
