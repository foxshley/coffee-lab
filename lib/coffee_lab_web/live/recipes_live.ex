defmodule CoffeeLabWeb.RecipesLive do
  @moduledoc "Read-only recipe library and immutable history."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.{Brews, Recipes}

  @impl true
  def mount(_params, _session, socket) do
    {:ok,
     socket
     |> assign(:page_title, "Recipe library")
     |> assign(:read_only, !Recipes.persistence_available?())
     |> stream_configure(:recipes, dom_id: &"recipe-#{&1["recipe_slug"]}")
     |> stream_configure(:history, dom_id: &"revision-#{&1["revision"]}")
     |> stream_configure(:brews, dom_id: &"brew-log-#{&1.id}")}
  end

  @impl true
  def handle_params(params, _url, %{assigns: %{live_action: :index}} = socket) do
    query = params |> Map.get("q", "") |> to_string() |> String.slice(0, 120)

    {:noreply,
     socket
     |> assign(:query, to_form(%{"q" => query}, as: :search))
     |> stream(:recipes, Recipes.list_recipes(query: query, limit: 50), reset: true)}
  end

  def handle_params(%{"slug" => slug}, _url, socket) do
    case Recipes.history(slug) do
      {:ok, [latest | _] = history} ->
        logs =
          case Brews.list_brews(slug) do
            {:ok, brews} -> brews
            _ -> []
          end

        {:noreply,
         socket
         |> assign(:latest, latest)
         |> stream(:history, history, reset: true)
         |> stream(:brews, logs, reset: true)}

      _ ->
        {:noreply,
         socket |> put_flash(:error, "Recipe not found.") |> push_navigate(to: ~p"/recipes")}
    end
  end

  @impl true
  def handle_event("search", %{"search" => %{"q" => query}}, socket) when is_binary(query) do
    {:noreply, push_patch(socket, to: ~p"/recipes?q=#{String.slice(query, 0, 120)}")}
  end

  defp yield(brew) do
    case Brews.extraction_yield(brew) do
      nil -> nil
      number -> Decimal.to_string(Decimal.round(number, 2)) <> "%"
    end
  end

  defp ratio(recipe), do: Float.round(recipe["water_g"] / recipe["coffee_g"], 1)

  defp device(recipe), do: get_in(recipe, ["equipment", "dripper", "model"]) || "Unknown dripper"

  defp duration(nil, nil), do: "Unspecified"
  defp duration(duration, nil), do: "#{duration} s"
  defp duration(nil, rate), do: "#{rate} g/s"
  defp duration(duration, rate), do: "#{duration} s · #{rate} g/s"
end
