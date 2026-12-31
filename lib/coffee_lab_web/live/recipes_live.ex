defmodule CoffeeLabWeb.RecipesLive do
  @moduledoc "Browse saved recipes and compare immutable revisions."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.{Brews, Recipes}

  @comparison_fields [
    {"Title", ["title"]},
    {"Bean", ["bean"]},
    {"Coffee dose", ["coffee_g"]},
    {"Water mass", ["water_g"]},
    {"Water temperature", ["temp_c"]},
    {"Grinder", ["equipment", "grinder"]},
    {"Dripper", ["equipment", "dripper"]},
    {"Filter", ["equipment", "filter"]},
    {"Server", ["equipment", "server"]},
    {"Target drawdown", ["target_drawdown_s"]},
    {"Pour schedule", ["pours"]},
    {"Simulation settings", ["simulation_snapshot"]}
  ]

  @impl true
  def mount(_params, _session, socket) do
    {:ok,
     socket
     |> assign(:page_title, "Recipe library")
     |> assign(:read_only, !Recipes.persistence_available?())
     |> stream_configure(:recipes, dom_id: &"recipe-#{&1["recipe_slug"]}")}
  end

  @impl true
  def handle_params(params, _url, %{assigns: %{live_action: :index}} = socket) do
    query = search_query(params["q"])
    trashed? = params["trash"] == "1" and !socket.assigns.read_only
    recipes = Recipes.list_recipes(query: query, limit: 50, trashed: trashed?)

    {:noreply,
     socket
     |> assign(:page_title, if(trashed?, do: "Trash", else: "Recipe library"))
     |> assign(:trashed?, trashed?)
     |> assign(:query, to_form(%{"q" => query}, as: :search))
     |> assign(:nav_recipe, if(trashed?, do: nil, else: List.first(recipes)))
     |> stream(:recipes, recipes, reset: true)}
  end

  def handle_params(%{"slug" => slug} = params, _url, socket) do
    case Recipes.history(slug) do
      {:ok, [latest | _] = history} ->
        selected = find_revision(history, params["revision"]) || latest
        comparison = find_revision(history, params["compare"])
        compared = if comparison != selected, do: comparison
        revisions = if compared, do: [selected, compared], else: [selected]

        {:noreply,
         assign(socket,
           page_title: selected["title"],
           latest: latest,
           selected: selected,
           nav_recipe: selected,
           revisions: revisions,
           revision_options: revision_options(history, latest),
           revision_form: revision_form(selected, compared),
           revision_notice: revision_notice(params, selected, comparison),
           changed_fields: changed_fields(selected, compared),
           last_brew: Brews.latest_brew(slug),
           brew_pages: brew_pages(slug, revisions, params)
         )}

      _ ->
        {:noreply,
         socket |> put_flash(:error, "Recipe not found.") |> push_navigate(to: ~p"/recipes")}
    end
  end

  @impl true
  def handle_event(
        "search",
        %{"search" => %{"q" => query}},
        %{assigns: %{live_action: :index}} = socket
      )
      when is_binary(query) do
    {:noreply, push_patch(socket, to: library_path(socket.assigns.trashed?, search_query(query)))}
  end

  def handle_event("trash-recipe", %{"slug" => slug}, %{assigns: %{read_only: false}} = socket) do
    case Recipes.trash_recipe(slug) do
      {:ok, _recipe} ->
        socket = put_flash(socket, :info, "Recipe moved to Trash.")

        if socket.assigns.live_action == :show do
          {:noreply, push_navigate(socket, to: ~p"/recipes")}
        else
          {:noreply, refresh_recipes(socket)}
        end

      {:error, _reason} ->
        {:noreply, put_flash(socket, :error, "Recipe could not be moved to Trash.")}
    end
  end

  def handle_event(
        "restore-recipe",
        %{"slug" => slug},
        %{assigns: %{read_only: false, trashed?: true}} = socket
      ) do
    case Recipes.restore_recipe(slug) do
      {:ok, _recipe} ->
        {:noreply,
         socket
         |> put_flash(:info, "Recipe restored.")
         |> refresh_recipes()}

      {:error, _reason} ->
        {:noreply, put_flash(socket, :error, "Recipe could not be restored.")}
    end
  end

  def handle_event(event, _params, socket) when event in ["trash-recipe", "restore-recipe"] do
    {:noreply, put_flash(socket, :error, "Recipe changes are not available here.")}
  end

  def handle_event("select-revisions", params, %{assigns: %{live_action: :show}} = socket) do
    slug = socket.assigns.selected["recipe_slug"]

    query =
      params
      |> Map.take(["revision", "compare"])
      |> Map.filter(fn {_key, value} -> is_binary(value) and byte_size(value) in 1..10 end)

    {:noreply, push_patch(socket, to: ~p"/recipes/#{slug}?#{query}")}
  end

  defp refresh_recipes(socket) do
    recipes =
      Recipes.list_recipes(
        query: socket.assigns.query[:q].value,
        limit: 50,
        trashed: socket.assigns.trashed?
      )

    socket
    |> assign(:nav_recipe, if(socket.assigns.trashed?, do: nil, else: List.first(recipes)))
    |> stream(:recipes, recipes, reset: true)
  end

  defp library_path(true, query), do: ~p"/recipes?trash=1&q=#{query}"
  defp library_path(false, query), do: ~p"/recipes?q=#{query}"

  defp search_query(value) when is_binary(value), do: String.slice(value, 0, 120)
  defp search_query(_), do: ""

  defp find_revision(history, value) when is_binary(value) and byte_size(value) in 1..10 do
    Enum.find(history, &(Integer.to_string(&1["revision"]) == value))
  end

  defp find_revision(_history, _value), do: nil

  defp revision_options(history, latest) do
    Enum.map(history, fn recipe ->
      number = recipe["revision"]
      suffix = if number == latest["revision"], do: " (latest)", else: ""
      {"Revision #{number}#{suffix}", number}
    end)
  end

  defp revision_form(selected, compared),
    do:
      to_form(%{
        "revision" => selected["revision"],
        "compare" => compared && compared["revision"]
      })

  defp revision_notice(params, selected, comparison) do
    cond do
      params["revision"] not in [nil, "", Integer.to_string(selected["revision"])] ->
        "That revision does not exist. Showing the latest revision."

      params["compare"] not in [nil, ""] and is_nil(comparison) ->
        "The comparison revision does not exist."

      comparison == selected ->
        "Choose a different revision to compare."

      true ->
        nil
    end
  end

  defp changed_fields(_selected, nil), do: []

  defp changed_fields(selected, compared) do
    for {label, path} <- @comparison_fields,
        get_in(selected, path) != get_in(compared, path),
        do: label
  end

  defp brew_pages(slug, revisions, params) do
    Map.new(revisions, fn recipe ->
      revision = recipe["revision"]
      page = parse_page(params["logs_#{revision}"])

      result =
        case Brews.list_brews_page(slug, revision, page) do
          {:ok, entries} -> entries
          _ -> %{logs: [], page: page, older?: false}
        end

      {revision, result}
    end)
  end

  defp parse_page(value) when is_binary(value) and byte_size(value) in 1..6 do
    case Integer.parse(value) do
      {page, ""} when page > 0 -> if page <= Brews.max_brew_page(), do: page, else: 1
      _ -> 1
    end
  end

  defp parse_page(_), do: 1

  defp brew_page_path([selected | comparison], pages, revision, page) do
    query = %{"revision" => selected["revision"]}

    query =
      if comparison == [], do: query, else: Map.put(query, "compare", hd(comparison)["revision"])

    query =
      Enum.reduce(pages, query, fn {number, entry}, acc ->
        current = if number == revision, do: page, else: entry.page
        if current > 1, do: Map.put(acc, "logs_#{number}", current), else: acc
      end)

    ~p"/recipes/#{selected["recipe_slug"]}?#{query}"
  end

  # Only comparison inputs are sent to the client hook. The associated recipe
  # revision belongs to this exact log, not the latest recipe.
  defp comparison_observation(brew) do
    measurements = [
      :actual_dose_g,
      :actual_water_g,
      :actual_temp_c,
      :surface_clear_s,
      :beverage_g,
      :beverage_at_s
    ]

    measurements
    |> Map.new(fn field ->
      value = Map.get(brew, field)
      {field, if(is_nil(value), do: nil, else: Decimal.to_string(value, :normal))}
    end)
    |> Map.merge(%{
      started_at: brew.started_at,
      elapsed_seconds: brew.elapsed_seconds,
      measured_pours: brew.measured_pours
    })
  end

  defp observation_time(brew), do: brew.started_at || brew.inserted_at

  defp measurement(nil, _unit), do: "Not measured"

  defp measurement(%Decimal{} = value, unit),
    do: Decimal.to_string(Decimal.normalize(value), :normal) <> unit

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
