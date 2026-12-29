defmodule CoffeeLab.Recipes.SimulationSnapshot do
  @moduledoc "Optional immutable replay assumptions, distinct from recipe facts."
  import Ecto.Changeset

  @path Path.expand("../../../priv/recipes/water-model-v2.json", __DIR__)
  @external_resource @path
  @model @path |> File.read!() |> Jason.decode!()
  @version @model["version"]
  @parameters @model["parameters"]

  def version, do: @version

  def fields do
    %{
      "version" => {:literal, @version},
      "overrides" =>
        {:object,
         Map.new(@parameters, fn {name, bounds} ->
           {name, {:number, bounds["min"], bounds["max"]}}
         end)}
    }
  end

  def validate_changeset(changeset) do
    validate_change(changeset, :simulation_snapshot, fn :simulation_snapshot, value ->
      if valid?(value),
        do: [],
        else: [
          simulation_snapshot:
            "must contain a supported model version and only bounded numeric overrides"
        ]
    end)
  end

  def valid?(nil), do: true

  def valid?(%{"version" => @version, "overrides" => overrides} = snapshot)
      when map_size(snapshot) == 2 and is_map(overrides) do
    Enum.all?(overrides, fn {name, value} ->
      case @parameters[name] do
        %{"min" => min, "max" => max} when is_number(value) -> value >= min and value <= max
        _ -> false
      end
    end)
  end

  def valid?(_), do: false

  # Unify integer and float encodings for idempotency while retaining the exact
  # JSON finite numeric representation; never hash the resolved/derived values.
  def canonical(snapshot) do
    Map.update!(snapshot, "overrides", fn overrides ->
      Map.new(overrides, fn {name, value} ->
        decimal = if is_integer(value), do: Decimal.new(value), else: Decimal.from_float(value)
        {name, decimal |> Decimal.normalize() |> Decimal.to_string()}
      end)
    end)
  end
end
