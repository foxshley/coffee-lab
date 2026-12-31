defmodule CoffeeLabWeb.PageControllerTest do
  use CoffeeLabWeb.ConnCase

  test "GET / opens the brew studio", %{conn: conn} do
    conn = get(conn, ~p"/")
    assert redirected_to(conn) == ~p"/brew"
  end
end
