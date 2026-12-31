defmodule CoffeeLabWeb.PageController do
  use CoffeeLabWeb, :controller

  def home(conn, _params) do
    redirect(conn, to: ~p"/brew")
  end
end
