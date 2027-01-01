defmodule CoffeeLabWeb.AccountLive do
  @moduledoc "Owner session and provider-backed sign-in guidance."
  use CoffeeLabWeb, :live_view

  @impl true
  def mount(_params, _session, socket) do
    if CoffeeLabWeb.OwnerAccess.oidc_enabled?() do
      {:ok, assign(socket, :page_title, "Account")}
    else
      {:ok, redirect(socket, to: ~p"/brew")}
    end
  end
end
