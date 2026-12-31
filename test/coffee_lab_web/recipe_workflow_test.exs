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
             "Edit in studio"
           )

    assert has_element?(
             view,
             ~s(#recipe-weekday-pour a[href="/timer/weekday-pour/2"]),
             "Timer"
           )
  end

  test "Delete moves the complete recipe to Trash and Restore returns it to the library", %{
    conn: conn
  } do
    assert {:ok, view, _html} = live(conn, ~p"/recipes")
    assert has_element?(view, "#recipe-weekday-pour button[data-confirm]", "Delete recipe")
    view |> element("#recipe-weekday-pour button", "Delete recipe") |> render_click()
    refute has_element?(view, "#recipe-weekday-pour")
    assert {:error, :not_found} = Recipes.history("weekday-pour")

    view |> element("a", "Trash") |> render_click()
    assert_patch(view, ~p"/recipes?trash=1")
    assert has_element?(view, "#recipe-weekday-pour h2", "Weekday pour, cooler")
    refute has_element?(view, "#recipe-weekday-pour a", "Edit in studio")

    view |> element("#recipe-weekday-pour button", "Restore") |> render_click()
    refute has_element?(view, "#recipe-weekday-pour")
    view |> element("a", "All recipes") |> render_click()
    assert_patch(view, ~p"/recipes")
    assert has_element?(view, "#recipe-weekday-pour h2", "Weekday pour, cooler")
    assert {:ok, [_, _]} = Recipes.history("weekday-pour")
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

  test "last actual brew links to the exact brewed revision, not the latest revision", %{
    conn: conn
  } do
    assert {:ok, _last} =
             Brews.log_brew("weekday-pour", 1, %{
               "started_at" => "2026-12-29T12:00:00Z",
               "beverage_g" => 78,
               "tasting_notes" => "A sweet cup"
             })

    assert {:ok, _logged_later} =
             Brews.log_brew("weekday-pour", 2, %{
               "started_at" => "2026-12-28T12:00:00Z",
               "tasting_notes" => "An older brew"
             })

    assert {:ok, view, _html} = live(conn, ~p"/recipes/weekday-pour")
    assert has_element?(view, "#last-actual-brew", "A sweet cup")
    assert has_element?(view, "#last-actual-brew", "Measured beverage: 78 g")
    refute has_element?(view, "#last-actual-brew", "An older brew")

    assert has_element?(
             view,
             ~s(#last-actual-brew a[href="/timer/weekday-pour/1"]),
             "Repeat unchanged"
           )

    assert has_element?(
             view,
             ~s(#last-actual-brew a[href="/brew/weekday-pour/1?experiment=1"]),
             "Try one change"
           )

    assert {:ok, historic, _html} = live(conn, ~p"/brew/weekday-pour/1?experiment=1")
    assert has_element?(historic, ~s(#brew-studio[data-experiment-mode="copy"]))

    assert {:ok, latest, _html} = live(conn, ~p"/brew/weekday-pour/2?experiment=1")
    assert has_element?(latest, ~s(#brew-studio[data-experiment-mode="revision"]))

    assert {:ok, _} = Recipes.trash_recipe("weekday-pour")
    assert Brews.latest_brew("weekday-pour") == nil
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

  test "reference timer cannot log even when its matching recipe is saved", %{conn: conn} do
    baseline = Recipes.baseline()
    slug = baseline["recipe_slug"]
    assert {:error, :not_found} = Recipes.get_recipe(slug, 1)

    assert {:ok, reference, _html} = live(conn, ~p"/timer")
    assert has_element?(reference, "#brew-timer-interactive[data-can-save=false]")
    assert has_element?(reference, ~s(#brew-timer-interactive[data-save-recipe-url="/brew"]))
    assert has_element?(reference, ".library-heading", "Using the reference recipe")
    assert has_element?(reference, ~s(.app-nav-tab[href="/brew"]))

    assert {:ok, _} = Recipes.save_recipe("saved-baseline", baseline, 0)

    attrs = %{"request_id" => "timer-reference-attempt", "elapsed_seconds" => 90}
    render_hook(reference, "log_brew", attrs)
    assert Brews.list_brews(slug) == {:ok, []}

    assert {:ok, saved, html} = live(conn, ~p"/timer/#{slug}/1")
    assert has_element?(saved, "#brew-timer-interactive[data-can-save=true]")
    assert has_element?(saved, ".library-heading", "Using revision 1")
    [_, scope] = Regex.run(~r/data-recovery-scope="([A-Za-z0-9_-]{43})"/, html)

    render_hook(saved, "log_brew", Map.put(attrs, "recovery_scope", "stale-scope"))
    assert Brews.list_brews(slug) == {:ok, []}

    render_hook(saved, "log_brew", Map.put(attrs, "recovery_scope", scope))
    assert {:ok, [observation]} = Brews.list_brews(slug)
    assert observation.revision_number == 1
    assert observation.elapsed_seconds == 90

    assert {:error, {:redirect, %{to: "/recipes"}}} = live(conn, ~p"/timer/#{slug}/99")
  end

  test "durable timer scope differs across revisions and binds server writes", %{conn: conn} do
    {:ok, _first, first_html} = live(conn, ~p"/timer/weekday-pour/1")
    {:ok, _second, second_html} = live(conn, ~p"/timer/weekday-pour/2")
    extract = fn html -> Regex.run(~r/data-recovery-scope="([A-Za-z0-9_-]{43})"/, html) end
    [_, first_scope] = extract.(first_html)
    [_, second_scope] = extract.(second_html)
    refute first_scope == second_scope

    {:ok, _recipe, identity} = Recipes.get_recipe_for_timer("weekday-pour", 1)
    attrs = %{"elapsed_seconds" => 90}

    assert {:error, :stale_revision} =
             Brews.log_brew("bound-observation", "weekday-pour", 2, attrs, identity)

    assert Brews.list_brews("weekday-pour") == {:ok, []}
    assert {:ok, _} = Brews.log_brew("bound-observation", "weekday-pour", 1, attrs, identity)
  end

  test "brew observation pages are bounded and preserve independent comparison pages", %{
    conn: conn
  } do
    [first, second] =
      for revision <- [1, 2] do
        for index <- 1..21 do
          assert {:ok, brew} =
                   Brews.log_brew("weekday-pour", revision, %{"tasting_notes" => "Cup #{index}"})

          brew
        end
      end

    [oldest_first | _] = first
    [oldest_second | _] = second
    latest_first = List.last(first)
    latest_second = List.last(second)

    assert {:ok, view, _html} = live(conn, ~p"/recipes/weekday-pour?revision=1&compare=2")
    assert has_element?(view, "#brew-logs-1 #brew-log-#{latest_first.id}")
    assert has_element?(view, "#brew-logs-2 #brew-log-#{latest_second.id}")
    refute has_element?(view, "#brew-log-#{oldest_first.id}")
    refute has_element?(view, "#brew-log-#{oldest_second.id}")

    view |> element("#older-brews-1") |> render_click()
    assert_patch(view, ~p"/recipes/weekday-pour?#{%{revision: 1, compare: 2, logs_1: 2}}")
    assert has_element?(view, "#brew-logs-1 #brew-log-#{oldest_first.id}")
    assert has_element?(view, "#brew-logs-2 #brew-log-#{latest_second.id}")
    refute has_element?(view, "#brew-log-#{latest_first.id}")
    refute has_element?(view, "#older-brews-1")

    view |> element("#older-brews-2") |> render_click()

    assert_patch(
      view,
      ~p"/recipes/weekday-pour?#{%{revision: 1, compare: 2, logs_1: 2, logs_2: 2}}"
    )

    assert has_element?(view, "#brew-logs-1 #brew-log-#{oldest_first.id}")
    assert has_element?(view, "#brew-logs-2 #brew-log-#{oldest_second.id}")

    render_patch(view, ~p"/recipes/weekday-pour?revision=1&compare=2&logs_1=bad&logs_2=999999999")
    assert has_element?(view, "#brew-logs-1 #brew-log-#{latest_first.id}")
    assert has_element?(view, "#brew-logs-2 #brew-log-#{latest_second.id}")
  end
end
