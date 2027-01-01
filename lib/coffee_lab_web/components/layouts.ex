defmodule CoffeeLabWeb.Layouts do
  @moduledoc """
  This module holds layouts and related functionality
  used by your application.
  """
  use CoffeeLabWeb, :html

  # Embed all files in layouts/* within this module.
  # The default root.html.heex file contains the HTML
  # skeleton of your application, namely HTML headers
  # and other static content.
  embed_templates "layouts/*"

  @doc """
  Renders your app layout.

  This function is typically invoked from every template,
  and it often contains your application menu, sidebar,
  or similar.

  ## Examples

      <Layouts.app flash={@flash}>
        <h1>Content</h1>
      </Layouts.app>

  """
  attr :flash, :map, required: true, doc: "the map of flash messages"

  attr :current_scope, :map,
    default: nil,
    doc: "the current [scope](https://phoenix.hexdocs.pm/scopes.html)"

  attr :immersive, :boolean, default: false, doc: "hides standard app chrome for viewport scenes"

  slot :inner_block, required: true

  def app(%{immersive: true} = assigns) do
    ~H"""
    {render_slot(@inner_block)}
    <.flash_group flash={@flash} />
    """
  end

  def app(assigns) do
    ~H"""
    <header class="navbar px-4 sm:px-6 lg:px-8">
      <div class="flex-1">
        <a href="/" class="flex-1 flex w-fit items-center gap-2">
          <img src={~p"/images/logo.svg"} width="36" />
          <span class="text-sm font-semibold">v{Application.spec(:phoenix, :vsn)}</span>
        </a>
      </div>
      <div class="flex-none">
        <ul class="flex px-1 space-x-4 items-center">
          <li>
            <a href="https://phoenixframework.org/" class="btn btn-ghost">Website</a>
          </li>
          <li>
            <a href="https://github.com/phoenixframework/phoenix" class="btn btn-ghost">GitHub</a>
          </li>
          <li>
            <.theme_toggle />
          </li>
          <li>
            <a href="https://phoenix.hexdocs.pm/overview.html" class="btn btn-primary">
              Get Started <span aria-hidden="true">&rarr;</span>
            </a>
          </li>
        </ul>
      </div>
    </header>

    <main class="px-4 py-20 sm:px-6 lg:px-8">
      <div class="mx-auto max-w-2xl space-y-4">
        {render_slot(@inner_block)}
      </div>
    </main>

    <.flash_group flash={@flash} />
    """
  end

  @doc "Shared Coffee Lab navigation for the LiveView notebook and timer."
  attr :current, :atom, required: true, values: [:studio, :recipes, :timer, :account]
  attr :studio_path, :string, default: "/brew"
  attr :recipes_path, :string, default: "/recipes"
  attr :timer_path, :string, default: nil

  def coffee_navigation(assigns) do
    assigns =
      assign(assigns, :routes, [
        {:studio, "Studio", assigns.studio_path},
        {:recipes, "Recipes", assigns.recipes_path},
        {:timer, "Timer", assigns.timer_path}
      ])

    ~H"""
    <header class="app-navigation">
      <div class="app-nav-brand">
        <div class="brew-brand"><span class="brand-mark" aria-hidden="true"></span> COFFEE LAB</div>
      </div>
      <div class="app-nav-utilities">
        <details class="app-utility-menu">
          <summary aria-label="App menu" title="App menu">
            <span class="app-utility-ellipsis" aria-hidden="true"></span>
          </summary>
          <div class="app-utility-panel">
            <%= if CoffeeLabWeb.OwnerAccess.oidc_enabled?() do %>
              <.link navigate={~p"/account"} aria-current={if @current == :account, do: "page"}>
                Account
              </.link>
              <hr class="app-utility-divider" />
            <% end %>
            <a href="/legal/about.html" target="_blank" rel="noopener">About Coffee Lab</a>
            <a
              class="app-source-link"
              href="/legal/index.html"
              target="_blank"
              rel="noopener"
              aria-label="Source &amp; license (opens in a new tab)"
            >
              Source &amp; license
            </a>
            <%= if CoffeeLabWeb.OwnerAccess.oidc_enabled?() do %>
              <hr class="app-utility-divider" />
              <form method="post" action="/auth/logout" class="app-account-panel">
                <button type="submit">Sign out</button>
              </form>
            <% end %>
          </div>
        </details>
      </div>
      <nav class="app-nav-tabs" aria-label="Coffee Lab">
        <%= for {page, label, path} <- @routes do %>
          <%= cond do %>
            <% page == @current -> %>
              <span class="app-nav-tab" aria-current="page">{label}</span>
            <% path -> %>
              <.link navigate={path} class="app-nav-tab">{label}</.link>
            <% true -> %>
              <span class="app-nav-tab" aria-disabled="true">{label}</span>
          <% end %>
        <% end %>
      </nav>
    </header>
    """
  end

  @doc """
  Shows the flash group with standard titles and content.

  ## Examples

      <.flash_group flash={@flash} />
  """
  attr :flash, :map, required: true, doc: "the map of flash messages"
  attr :id, :string, default: "flash-group", doc: "the optional id of flash container"

  def flash_group(assigns) do
    ~H"""
    <div id={@id} aria-live="polite">
      <.flash kind={:info} flash={@flash} />
      <.flash kind={:error} flash={@flash} />

      <.flash
        id="client-error"
        kind={:error}
        title={gettext("We can't find the internet")}
        phx-disconnected={
          show(".phx-client-error #client-error")
          |> JS.remove_attribute("hidden", to: ".phx-client-error #client-error")
        }
        phx-connected={hide("#client-error") |> JS.set_attribute({"hidden", ""})}
        hidden
      >
        {gettext("Attempting to reconnect")}
        <.icon name="hero-arrow-path" class="ml-1 size-3 motion-safe:animate-spin" />
      </.flash>

      <.flash
        id="server-error"
        kind={:error}
        title={gettext("Something went wrong!")}
        phx-disconnected={
          show(".phx-server-error #server-error")
          |> JS.remove_attribute("hidden", to: ".phx-server-error #server-error")
        }
        phx-connected={hide("#server-error") |> JS.set_attribute({"hidden", ""})}
        hidden
      >
        {gettext("Attempting to reconnect")}
        <.icon name="hero-arrow-path" class="ml-1 size-3 motion-safe:animate-spin" />
      </.flash>
    </div>
    """
  end

  @doc """
  Provides dark vs light theme toggle based on themes defined in app.css.

  See <head> in root.html.heex which applies the theme before page load.
  """
  def theme_toggle(assigns) do
    ~H"""
    <div class="card relative flex flex-row items-center border-2 border-base-300 bg-base-300 rounded-full">
      <div class="absolute w-1/3 h-full rounded-full border-1 border-base-200 bg-base-100 brightness-200 left-0 [[data-theme=light]_&]:left-1/3 [[data-theme=dark]_&]:left-2/3 [[data-theme-source=system]_&]:!left-0 transition-[left]" />

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="system"
      >
        <.icon name="hero-computer-desktop-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="light"
      >
        <.icon name="hero-sun-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="dark"
      >
        <.icon name="hero-moon-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>
    </div>
    """
  end
end
