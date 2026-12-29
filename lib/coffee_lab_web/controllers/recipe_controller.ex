defmodule CoffeeLabWeb.RecipeController do
  use CoffeeLabWeb, :controller

  alias CoffeeLab.Recipes

  def baseline(conn, _params), do: json(conn, Recipes.baseline())
end
