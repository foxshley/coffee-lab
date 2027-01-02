defmodule CoffeeLabWeb.Router do
  use CoffeeLabWeb, :router

  pipeline :browser do
    plug CoffeeLabWeb.OwnerAccess, :require_front_door
    plug :accepts, ["html"]
    plug :fetch_session
    plug CoffeeLabWeb.OwnerAccess, :put_owner_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {CoffeeLabWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
  end

  pipeline :api do
    plug CoffeeLabWeb.OwnerAccess, :require_front_door
    plug :accepts, ["json"]
  end

  scope "/", CoffeeLabWeb do
    pipe_through :browser

    get "/", PageController, :home
    post "/account/verify", AccountController, :verify
    post "/account/passkey-status", AccountController, :passkey_status
    post "/account/password-reset", AccountController, :password_reset
    post "/account/sign-out-browser", AccountController, :sign_out_browser
    post "/account/sign-out-all", AccountController, :sign_out_all

    live_session :owner,
      session: {CoffeeLabWeb.OwnerAccess, :owner_live_session, []},
      on_mount: [{CoffeeLabWeb.OwnerAccess, :ensure_owner}] do
      live "/brew", BrewLive, :show
      live "/brew/:slug/:revision", BrewLive, :show
      live "/timer", TimerLive, :reference
      live "/timer/:slug/:revision", TimerLive, :show
      live "/account", AccountLive, :show
      live "/catalog", CatalogLive, :index
      live "/recipes", RecipesLive, :index
      live "/recipes/:slug", RecipesLive, :show
    end
  end

  scope "/api", CoffeeLabWeb do
    pipe_through :api

    get "/recipes/baseline", RecipeController, :baseline
  end

  # Enable LiveDashboard in development
  if Application.compile_env(:coffee_lab, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: CoffeeLabWeb.Telemetry
    end
  end
end
