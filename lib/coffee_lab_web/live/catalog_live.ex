defmodule CoffeeLabWeb.CatalogLive do
  @moduledoc "Reusable metadata presets. Recipe revisions snapshot the selected names."
  use CoffeeLabWeb, :live_view
  alias CoffeeLab.{Catalog, Recipes}

  @impl true
  def mount(_params, _session, socket) do
    {:ok,
     socket
     |> assign(:page_title, "Coffee catalog")
     |> assign(:can_save, Recipes.persistence_available?())
     |> assign(:timer_path, timer_path())
     |> assign(:bean_form, to_form(%{}, as: :bean))
     |> assign(:equipment_form, to_form(%{}, as: :equipment))
     |> refresh()}
  end

  @impl true
  def handle_event("create_bean", %{"bean" => attrs}, socket),
    do: save(Catalog.create_bean(attrs), :bean_form, "bean", socket)

  def handle_event("create_equipment", %{"equipment" => attrs}, socket),
    do: save(Catalog.create_equipment(attrs), :equipment_form, "equipment", socket)

  defp timer_path do
    case Recipes.list_recipes(limit: 1) do
      [recipe] -> ~p"/timer/#{recipe["recipe_slug"]}/#{recipe["revision"]}"
      [] -> ~p"/timer"
    end
  end

  defp refresh(socket) do
    socket
    |> stream(:beans, Catalog.list_beans(), reset: true)
    |> stream(:equipment, Catalog.list_equipment(), reset: true)
  end

  defp save({:ok, _}, form, name, socket),
    do:
      {:noreply,
       socket
       |> assign(form, to_form(%{}, as: name))
       |> refresh()
       |> put_flash(:info, "Preset saved.")}

  defp save({:error, %Ecto.Changeset{} = cs}, form, name, socket),
    do: {:noreply, assign(socket, form, to_form(cs, as: name, action: :validate))}

  defp save(_, _, _, socket),
    do:
      {:noreply,
       put_flash(socket, :error, "Preset not saved. Database unavailable or invalid data.")}
end
