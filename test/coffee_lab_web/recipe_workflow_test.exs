defmodule CoffeeLabWeb.RecipeWorkflowTest do
  use CoffeeLabWeb.ConnCase, async: false

  import Phoenix.LiveViewTest

  alias CoffeeLab.{Brews, Recipes}

  @moduletag :database

  setup do
    recipe =
      Recipes.baseline()
      |> Map.merge(%{
        "recipe_slug" => "weekday-pour",
        "title" => "Weekday pour",
        "bean" => "Kenya"
      })

    assert {:ok, first} = Recipes.save_recipe("weekday-first", recipe, 0)
    revised = Map.merge(recipe, %{"title" => "Weekday pour, cooler", "temp_c" => 84})
    assert {:ok, latest} = Recipes.save_recipe("weekday-second", revised, 1)

    %{first: first, latest: latest}
  end

  test "the library finds a recipe by bean and links to its exact revision", %{conn: conn} do
    assert {:ok, view, _html} = live(conn, ~p"/recipes?q=Kenya")
    assert has_element?(view, "#recipe-weekday-pour h2", "Weekday pour, cooler")
    assert has_element?(view, ~s(#recipe-weekday-pour a[href="/recipes/weekday-pour?revision=2"]))

    assert has_element?(
             view,
             ~s(#recipe-weekday-pour a[href="/brew/weekday-pour/2"]),
             "Open in studio"
           )

    assert has_element?(
             view,
             ~s(#recipe-weekday-pour a[href="/timer/weekday-pour/2"]),
             "Brew timer"
           )
  end

  test "revision selection is bookmarkable and comparison keeps observations separate", context do
    assert {:ok, first_log} =
             Brews.log_brew("weekday-pour", 1, %{
               "started_at" => "2026-12-28T12:00:00Z",
               "actual_dose_g" => 6,
               "beverage_g" => 78,
               "tds_percent" => 1.5,
               "tasting_notes" => "A sweet cup"
             })

    assert {:ok, latest_log} = Brews.log_brew("weekday-pour", 2, %{"tasting_notes" => "Bright"})
    assert {:ok, view, _html} = live(context.conn, ~p"/recipes/weekday-pour")
    assert has_element?(view, "#revision-2")
    refute has_element?(view, "#revision-1")

    assert has_element?(
             view,
             "#brew-logs-2 #brew-log-#{latest_log.id}",
             "Actual dose: Not measured"
           )

    refute has_element?(view, "#brew-log-#{first_log.id}")

    view |> form("#revision-picker", %{"revision" => "1", "compare" => "2"}) |> render_submit()

    query = %{"revision" => "1", "compare" => "2"}
    path = ~p"/recipes/weekday-pour?#{query}"
    assert_patch(view, path)
    assert {:ok, bookmarked, _html} = live(context.conn, path)

    for current <- [view, bookmarked] do
      assert has_element?(current, "#revision-1 h2", "Weekday pour")
      assert has_element?(current, "#revision-2 h2", "Weekday pour, cooler")
      assert has_element?(current, "#revision-differences", "Changed: Title, Water temperature.")
      assert has_element?(current, "#brew-logs-1 #brew-log-#{first_log.id}", "Yield: 19.50%")

      assert has_element?(
               current,
               "#brew-logs-2 #brew-log-#{latest_log.id}",
               "Yield: Not available"
             )

      refute has_element?(current, "#brew-logs-2 #brew-log-#{first_log.id}")
    end

    assert Recipes.history("weekday-pour") == {:ok, [context.latest, context.first]}
  end

  test "invalid and identical revision selections do not render a misleading comparison", %{
    conn: conn
  } do
    assert {:ok, view, _html} = live(conn, ~p"/recipes/weekday-pour?revision=4000&compare=9999")
    assert has_element?(view, "#revision-notice", "Showing the latest revision")
    assert has_element?(view, "#revision-2")
    refute has_element?(view, "#revision-differences")

    render_patch(view, ~p"/recipes/weekday-pour?revision=1&compare=1")
    assert has_element?(view, "#revision-notice", "Choose a different revision")
    assert has_element?(view, "#revision-1")
    refute has_element?(view, "#revision-differences")
  end

  test "the timer shows cumulative scale targets and returns to the brewed revision", %{
    conn: conn
  } do
    assert {:ok, view, _html} = live(conn, ~p"/timer/weekday-pour/1")
    assert has_element?(view, ~s([data-timer-step="0"]), "18 g total")
    assert has_element?(view, ~s([data-timer-step="1"]), "54 g total")
    assert has_element?(view, ~s([data-timer-step="2"]), "90 g total")
    assert has_element?(view, ~s(#timer-log a[href="/recipes/weekday-pour?revision=1"]))
  end
end
