defmodule CoffeeLabWeb.AccountLive do
  @moduledoc "Owner session and provider-backed sign-in actions."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.WebAuth.{OwnerSessions, PasswordReset}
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
           reset_ready: enabled and OwnerSessions.reset_authorized?(digest, scope)
         )}

      :error ->
        {:ok, redirect(socket, to: ~p"/brew")}
    end
  end
end
