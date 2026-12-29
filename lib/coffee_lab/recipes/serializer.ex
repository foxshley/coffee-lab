defmodule CoffeeLab.Recipes.Serializer do
  @moduledoc "The shared JSON-shaped recipe contract for web and MCP adapters."
  alias CoffeeLab.Recipes.{Contract, RecipeRevision, SimulationSnapshot}

  def dto(slug, %RecipeRevision{} = r, number_format \\ &number/1) do
    dto = %{
      "schema_version" => Contract.version(),
      "recipe_slug" => slug,
      "revision" => r.number,
      "title" => r.title,
      "coffee_g" => number_format.(r.coffee_g),
      "water_g" => number_format.(r.water_g),
      "temp_c" => number_format.(r.temp_c),
      "bean" => r.bean,
      "equipment" => equipment_snapshot(r.equipment, number_format),
      "target_drawdown_s" =>
        if(is_nil(r.target_drawdown_min_s),
          do: nil,
          else: %{"min" => r.target_drawdown_min_s, "max" => r.target_drawdown_max_s}
        ),
      "pours" =>
        Enum.map(r.pours, fn p ->
          %{
            "start_s" => number_format.(p.start_s),
            "grams" => number_format.(p.grams),
            "duration_s" => number_format.(p.duration_s),
            "rate_g_s" => number_format.(p.rate_g_s),
            "agitation" => if(p.agitation, do: Atom.to_string(p.agitation))
          }
        end)
    }

    if r.simulation_snapshot,
      do: Map.put(dto, "simulation_snapshot", r.simulation_snapshot),
      else: dto
  end

  defp transform_attrs(%{"target_drawdown_s" => %{"min" => min, "max" => max}} = dto),
    do:
      {:ok,
       dto
       |> Map.drop(["schema_version", "recipe_slug", "revision", "target_drawdown_s"])
       |> Map.merge(%{"target_drawdown_min_s" => min, "target_drawdown_max_s" => max})}

  defp transform_attrs(dto) when is_map(dto) do
    if is_nil(dto["target_drawdown_s"]),
      do:
        {:ok,
         dto
         |> Map.drop(["schema_version", "recipe_slug", "revision", "target_drawdown_s"])
         |> Map.merge(%{"target_drawdown_min_s" => nil, "target_drawdown_max_s" => nil})},
      else: {:error, :invalid_request}
  end

  def attrs(dto) do
    with :ok <- Contract.validate(dto), do: transform_attrs(dto)
  end

  def digest(slug, revision, expected) do
    canonical = dto(slug, revision, &canonical_number/1) |> Map.delete("schema_version")

    canonical =
      if revision.simulation_snapshot,
        do: Map.update!(canonical, "simulation_snapshot", &SimulationSnapshot.canonical/1),
        else: canonical

    :crypto.hash(:sha256, :erlang.term_to_binary({expected, canonical}, [:deterministic]))
  end

  # Leave absent optional servers out of canonical payloads so old save receipts remain replayable.
  defp equipment_snapshot(items, number_format) do
    snapshot = %{
      "grinder" => grinder(items.grinder, number_format),
      "dripper" => equipment(items.dripper),
      "filter" => equipment(items.filter)
    }

    if items.server, do: Map.put(snapshot, "server", equipment(items.server)), else: snapshot
  end

  defp number(nil), do: nil
  defp number(%Decimal{} = n), do: Decimal.to_float(n)
  defp canonical_number(nil), do: nil
  defp canonical_number(%Decimal{} = n), do: n |> Decimal.normalize() |> Decimal.to_string()
  defp equipment(nil), do: nil
  defp equipment(item), do: %{"model" => item.model}
  defp grinder(nil, _format), do: nil

  defp grinder(item, format),
    do: %{"model" => item.model, "setting" => format.(item.setting), "unit" => item.unit}
end
