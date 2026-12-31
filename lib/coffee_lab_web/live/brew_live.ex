defmodule CoffeeLabWeb.BrewLive do
  @moduledoc "Hosts an editable browser draft; explicit saves go through the recipe context."
  use CoffeeLabWeb, :live_view

  alias CoffeeLab.{Catalog, Recipes}

  @impl true
  def mount(params, _session, socket) do
    case select_recipe(params) do
      {:ok, selected} ->
        {:ok,
         assign(socket,
           page_title: "Brew Studio",
           selected: selected,
           experiment_mode: experiment_mode(params, selected),
           reference: Recipes.baseline(),
           use_baseline_api: !Map.has_key?(params, "slug"),
           resume_playback: !Map.has_key?(params, "slug") and params["new"] != "1",
           can_save: Recipes.persistence_available?(),
           studio_catalog: studio_catalog()
         )}

      :error ->
        {:ok,
         socket |> put_flash(:error, "Recipe revision not found.") |> redirect(to: ~p"/recipes")}
    end
  end

  @impl true
  def handle_event(
        "save_recipe",
        %{"request_id" => id, "recipe" => dto, "expected_revision" => expected},
        socket
      )
      when is_binary(id) and is_map(dto) and is_integer(expected) and expected >= 0 do
    reply =
      if Recipes.persistence_available?() do
        case Recipes.save_recipe(id, dto, expected) do
          {:ok, saved} ->
            %{ok: true, recipe: saved}

          {:error, reason} ->
            %{
              ok: false,
              message: save_error(reason),
              error: CoffeeLab.Recipes.Contract.errors(reason)
            }
        end
      else
        %{ok: false, message: "Saving is unavailable in reference mode."}
      end

    {:reply, reply, socket}
  end

  def handle_event("save_recipe", _params, socket),
    do: {:reply, %{ok: false, message: "Invalid save request."}, socket}

  # Send only fields needed by the browser editor, not complete catalog records.
  defp studio_catalog do
    equipment = Catalog.list_equipment()

    [:grinder, :dripper, :filter, :server]
    |> Map.new(fn kind ->
      items =
        equipment
        |> Enum.filter(&(&1.kind == kind))
        |> Enum.map(&%{model: &1.model, unit: &1.setting_unit})

      {kind, items}
    end)
    |> Map.put(:beans, Enum.map(Catalog.list_beans(), & &1.name))
  end

  defp select_recipe(%{"slug" => slug, "revision" => rev}) do
    with {number, ""} when number > 0 <- Integer.parse(rev),
         {:ok, recipe} <- Recipes.get_recipe(slug, number) do
      {:ok, recipe}
    else
      _ -> :error
    end
  end

  defp select_recipe(_params), do: {:ok, Recipes.baseline()}

  # A historical baseline stays exact. Saving it against a newer revision
  # would either fail or silently undo changes made since the logged brew.
  defp experiment_mode(%{"slug" => slug, "experiment" => "1"}, %{"revision" => revision}) do
    if Recipes.persistence_available?() do
      case Recipes.get_recipe(slug) do
        {:ok, %{"revision" => ^revision}} -> "revision"
        {:ok, _latest} -> "copy"
        _ -> nil
      end
    end
  end

  defp experiment_mode(_params, _selected), do: nil

  defp save_error(:recipe_trashed),
    do: "This recipe is in Trash. Restore it from the library before saving."

  defp save_error(:revision_conflict),
    do:
      "A newer revision exists. Reopen it from the library before saving, or use a different slug to save a new recipe."

  defp save_error(:request_conflict),
    do: "This request was already used for different data. Edit the draft and retry."

  defp save_error(:database_unavailable), do: "Database unavailable. Your draft is unchanged."

  defp save_error(:invalid_request),
    do: "Invalid recipe or request ID. Check the draft and try again."

  defp save_error({:invalid_recipe, %{path: path, message: message}}),
    do: "Recipe not saved: #{path} #{message}."

  defp save_error(%Ecto.Changeset{} = cs) do
    errors =
      Ecto.Changeset.traverse_errors(cs, fn {message, opts} ->
        Enum.reduce(opts, message, fn {key, value}, acc ->
          String.replace(acc, "%{#{key}}", inspect(value))
        end)
      end)

    "Recipe not saved: " <> inspect(errors, limit: 20, printable_limit: 500)
  end

  defp save_error(_), do: "Recipe not saved. Check the slug and draft values."
end
