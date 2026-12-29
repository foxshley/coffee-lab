defmodule CoffeeLabWeb.PageController do
  use CoffeeLabWeb, :controller

  def home(conn, _params) do
    render(conn, :home)
  end
end
