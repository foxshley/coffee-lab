defmodule CoffeeLabWeb.TimerLive do
  @moduledoc "Real-time timers for reference recipes and saved immutable revisions."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.{Brews, Recipes}

  @impl true
  def mount(_params, _session, %{assigns: %{live_action: :reference}} = socket) do
    {:ok, assign_timer(socket, Recipes.baseline(), true)}
  end

  def mount(%{"slug" => slug, "revision" => revision}, _session, socket) do
    with {number, ""} when number > 0 <- Integer.parse(revision),
         {:ok, recipe} <- Recipes.get_recipe(slug, number) do
      {:ok, assign_timer(socket, recipe, not Recipes.persistence_available?())}
    else
      _ ->
        {:ok,
         socket |> put_flash(:error, "Recipe revision not found.") |> redirect(to: ~p"/recipes")}
    end
  end

  @impl true
  def handle_event("log_brew", attrs, socket) when is_map(attrs) do
    recipe = socket.assigns.recipe

    reply =
      if socket.assigns.can_save and Recipes.persistence_available?() do
        case Brews.log_brew(
               attrs["request_id"],
               recipe["recipe_slug"],
               recipe["revision"],
               Map.delete(attrs, "request_id")
             ) do
          {:ok, brew} ->
            yield = Brews.extraction_yield(brew)

            %{
              ok: true,
              extraction_yield:
                if(yield, do: Decimal.to_string(Decimal.round(yield, 2)), else: nil)
            }

          {:error, %Ecto.Changeset{} = cs} ->
            %{
              ok: false,
              rejected: true,
              message:
                "Check the log values: " <>
                  inspect(Ecto.Changeset.traverse_errors(cs, fn {message, _} -> message end))
            }

          {:error, :request_conflict} ->
            %{
              ok: false,
              message:
                "Attempt ID already belongs to another observation. Check recipe history before starting a new brew."
            }

          {:error, :recipe_trashed} ->
            %{
              ok: false,
              rejected: true,
              message:
                "This recipe is in Trash. Restore it before saving. The draft is unchanged."
            }

          {:error, reason} when reason in [:invalid_request, :not_found] ->
            %{ok: false, rejected: true, message: "Invalid brew request. The draft is unchanged."}

          _ ->
            %{ok: false, message: "No confirmation. Retry the same saved attempt."}
        end
      else
        %{ok: false, message: "Reference mode: saving is disabled."}
      end

    {:reply, reply, socket}
  end

  defp assign_timer(socket, recipe, reference_mode) do
    slug = recipe["recipe_slug"]
    revision = recipe["revision"]

    assign(socket,
      page_title: "Real brew timer",
      recipe: recipe,
      pour_steps: pour_steps(recipe["pours"]),
      reference_mode: reference_mode,
      can_save: not reference_mode,
      studio_path: if(reference_mode, do: ~p"/brew", else: ~p"/brew/#{slug}/#{revision}"),
      timer_path: if(reference_mode, do: ~p"/timer", else: ~p"/timer/#{slug}/#{revision}"),
      history_path:
        if(reference_mode, do: ~p"/recipes", else: ~p"/recipes/#{slug}?revision=#{revision}")
    )
  end

  defp pour_steps(pours) do
    # The scale shows cumulative water, but each recipe pour records an increment.
    {steps, _total} =
      Enum.map_reduce(pours, Decimal.new(0), fn pour, total ->
        total = Decimal.add(total, decimal(pour["grams"]))
        {{pour, Decimal.to_string(Decimal.normalize(total), :normal)}, total}
      end)

    steps
  end

  defp decimal(value) when is_integer(value), do: Decimal.new(value)
  defp decimal(value) when is_float(value), do: Decimal.from_float(value)
end
