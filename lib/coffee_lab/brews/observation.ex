defmodule CoffeeLab.Brews.Observation do
  @moduledoc """
  Validation rules for experimental measurements. Raw scale traces are facts,
  never inferred flows. All timings use seconds from the same brew start.
  """

  import Ecto.Changeset

  @path Path.expand("../../../priv/brews/observation-v1.json", __DIR__)
  @external_resource @path
  @specification @path |> File.read!() |> Jason.decode!()
  @max_seconds @specification["max_seconds"]
  @max_mass @specification["max_mass_g"]
  @max_pours @specification["max_pours"]
  @max_samples @specification["max_samples"]
  @precision @specification["decimal_places"]
  @micro Integer.pow(10, @precision)
  @kinds @specification["scale_kinds"]
  @agitations @specification["agitations"]

  def fields do
    [
      :actual_water_g,
      :actual_temp_c,
      :surface_clear_s,
      :beverage_at_s,
      :measured_pours,
      :scale_trace
    ]
  end

  def canonical(%Decimal{} = value), do: Decimal.to_string(Decimal.normalize(value), :normal)

  def canonical(%{"start_s" => _, "duration_s" => _, "grams" => _} = pour),
    do: canonical_map(Map.put_new(pour, "agitation", nil))

  def canonical(value) when is_map(value), do: canonical_map(value)
  def canonical(value) when is_list(value), do: Enum.map(value, &canonical/1)
  def canonical(value) when is_integer(value), do: Integer.to_string(value)

  def canonical(value) when is_float(value),
    do: Decimal.to_string(Decimal.normalize(Decimal.from_float(value)), :normal)

  def canonical(value), do: value

  defp canonical_map(value),
    do:
      value
      |> Enum.sort_by(&elem(&1, 0))
      |> Enum.map(fn {key, item} -> [key, canonical(item)] end)

  def validate(changeset) do
    changeset =
      Enum.reduce(
        Map.take(@specification["measurements"], [
          "actual_water_g",
          "actual_temp_c",
          "surface_clear_s",
          "beverage_at_s"
        ]),
        changeset,
        fn {name, bounds}, acc ->
          field = String.to_existing_atom(name)

          acc
          |> validate_number(field,
            greater_than_or_equal_to: bounds["min"],
            less_than_or_equal_to: bounds["max"]
          )
          |> validate_change(field, fn key, value ->
            if accurate_decimal?(value), do: [], else: [{key, "at most six decimal places"}]
          end)
        end
      )

    changeset
    |> validate_change(:measured_pours, fn key, value ->
      if valid_pours?(value),
        do: [],
        else: [{key, "must contain ordered, non-overlapping actual pours"}]
    end)
    |> validate_change(:scale_trace, fn key, value ->
      if valid_trace?(value), do: [], else: [{key, "must identify the scale and ordered samples"}]
    end)
    |> validate_timing()
    |> validate_measurements()
  end

  defp accurate_decimal?(%Decimal{} = value) do
    Decimal.equal?(value, Decimal.round(value, @precision))
  end

  defp accurate_decimal?(value), do: is_integer(value)

  defp bounded?(n, low, high) when is_number(n) do
    n >= low and n <= high and abs(n * @micro - round(n * @micro)) < 0.0001
  end

  defp bounded?(_, _, _), do: false

  defp valid_pours?(pours) when is_list(pours) and length(pours) in 1..@max_pours do
    Enum.reduce_while(pours, 0, fn pour, end_time ->
      if valid_pour?(pour) and round(pour["start_s"] * @micro) >= end_time do
        finish = round(pour["start_s"] * @micro) + round(pour["duration_s"] * @micro)
        if finish <= @max_seconds * @micro, do: {:cont, finish}, else: {:halt, :invalid}
      else
        {:halt, :invalid}
      end
    end) != :invalid
  end

  defp valid_pours?(_), do: false

  defp valid_pour?(%{"start_s" => start, "duration_s" => duration, "grams" => grams} = pour) do
    Map.keys(pour) -- ["start_s", "duration_s", "grams", "agitation"] == [] and
      bounded?(start, 0, @max_seconds) and bounded?(duration, 0.000001, @max_seconds) and
      bounded?(grams, 0.000001, @max_mass) and
      (is_nil(pour["agitation"]) or pour["agitation"] in @agitations)
  end

  defp valid_pour?(_), do: false

  defp valid_trace?(%{"kind" => kind, "samples" => samples} = trace)
       when kind in @kinds and is_list(samples) and length(samples) in 1..@max_samples do
    map_size(trace) == 2 and
      Enum.reduce_while(samples, -1, fn sample, previous ->
        if valid_sample?(sample, kind) and sample["time_s"] > previous,
          do: {:cont, sample["time_s"]},
          else: {:halt, :invalid}
      end) != :invalid
  end

  defp valid_trace?(_), do: false

  defp valid_sample?(%{"time_s" => time, "grams" => grams} = sample, kind) do
    map_size(sample) == 2 and bounded?(time, 0, @max_seconds) and
      bounded?(grams, if(kind == "scale_load", do: -@max_mass, else: 0), @max_mass)
  end

  defp valid_sample?(_, _), do: false

  defp validate_measurements(%{valid?: false} = changeset), do: changeset

  defp validate_measurements(changeset) do
    pours = get_field(changeset, :measured_pours)
    water = get_field(changeset, :actual_water_g)
    beverage = get_field(changeset, :beverage_g)
    measured_at = get_field(changeset, :beverage_at_s)
    clear = get_field(changeset, :surface_clear_s)

    changeset =
      if pours do
        total = pours |> Enum.map(&round(&1["grams"] * @micro)) |> Enum.sum()
        total_g = Decimal.div(total, @micro)

        cond do
          total > @max_mass * @micro ->
            add_error(changeset, :measured_pours, "total pour mass exceeds 5000 g")

          water && !Decimal.equal?(water, total_g) ->
            add_error(changeset, :measured_pours, "complete schedule must sum to actual water")

          true ->
            changeset
        end
      else
        changeset
      end

    changeset =
      if measured_at && is_nil(beverage),
        do: add_error(changeset, :beverage_at_s, "requires final beverage mass"),
        else: changeset

    if clear && measured_at && Decimal.compare(measured_at, clear) == :lt,
      do: add_error(changeset, :beverage_at_s, "must not precede surface clear"),
      else: changeset
  end

  defp validate_timing(%{valid?: false} = changeset), do: changeset

  defp validate_timing(changeset) do
    pours = get_field(changeset, :measured_pours)

    if pours do
      last = List.last(pours)
      finish = Decimal.new(round(last["start_s"] * @micro + last["duration_s"] * @micro))
      finish = Decimal.div(finish, @micro)

      Enum.reduce([:surface_clear_s, :beverage_at_s], changeset, fn field, acc ->
        case get_field(acc, field) do
          nil ->
            acc

          time ->
            if Decimal.compare(time, finish) == :lt,
              do: add_error(acc, field, "must not precede the end of the last recorded pour"),
              else: acc
        end
      end)
    else
      changeset
    end
  end
end
