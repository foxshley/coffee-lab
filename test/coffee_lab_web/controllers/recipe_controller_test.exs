defmodule CoffeeLabWeb.RecipeControllerTest do
  use CoffeeLabWeb.ConnCase, async: true

  test "serves the DTO with explicit unknown fields and target bounds", %{conn: conn} do
    conn = get(conn, ~p"/api/recipes/baseline")

    assert %{
             "recipe_slug" => "sweet-and-silky-ud71",
             "revision" => 1,
             "coffee_g" => 6,
             "water_g" => 90,
             "temp_c" => 87,
             "bean" => nil,
             "equipment" => %{"filter" => nil},
             "target_drawdown_s" => %{"min" => 120, "max" => 150},
             "pours" => pours
           } = json_response(conn, 200)

    assert Enum.map(pours, & &1["grams"]) == [18, 36, 36]
    assert Enum.all?(pours, &match?(%{"duration_s" => nil, "rate_g_s" => nil}, &1))
  end

  test "does not accept recipe writes", %{conn: conn} do
    assert response(post(conn, ~p"/api/recipes/baseline", %{}), 404)
  end
end
