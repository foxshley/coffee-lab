defmodule CoffeeLab.Recipes.RecipeRevisionTest do
  use ExUnit.Case, async: true

  alias CoffeeLab.Recipes.{Baseline, RecipeRevision}

  test "validates the versioned baseline without filling gaps in the recipe" do
    assert {:ok, revision} = Ecto.Changeset.apply_action(Baseline.validate(), :insert)
    assert Decimal.equal?(revision.coffee_g, 6)
    assert Decimal.equal?(revision.water_g, 90)
    assert Decimal.equal?(revision.temp_c, 87)
    assert revision.equipment.dripper.model == "UD71"
    assert revision.equipment.grinder.model == "Timemore S5 Pro"
    assert revision.equipment.filter == nil
    assert revision.bean == nil
    assert {revision.target_drawdown_min_s, revision.target_drawdown_max_s} == {120, 150}
    assert Enum.map(revision.pours, &Decimal.to_integer(&1.start_s)) == [0, 30, 60]
    assert Enum.map(revision.pours, &Decimal.to_integer(&1.grams)) == [18, 36, 36]
    assert Enum.all?(revision.pours, &is_nil(&1.duration_s))
    assert Enum.all?(revision.pours, &is_nil(&1.rate_g_s))
  end

  test "rejects an incomplete or inconsistent water target" do
    assert %{pours: ["must sum to the water target"]} = errors(%{"water_g" => 91})
    assert %{pours: [_missing]} = errors(%{"pours" => []})
  end

  test "validates mass, temperature and drawdown ranges" do
    assert %{coffee_g: [_], temp_c: [_], target_drawdown_max_s: [_]} =
             errors(%{"coffee_g" => 0, "temp_c" => 101, "target_drawdown_min_s" => 160})
  end

  test "rejects out-of-order or overlapping pours" do
    pours = Baseline.recipe()["pours"]

    assert %{pours: ["must be ordered by start time without overlap"]} =
             errors(%{"pours" => Enum.reverse(pours)})

    assert %{pours: ["must be ordered by start time without overlap"]} =
             errors(%{"pours" => List.update_at(pours, 0, &Map.put(&1, "duration_s", 31))})

    assert %{pours: ["must be ordered by start time without overlap"]} =
             errors(%{"pours" => List.update_at(pours, 0, &Map.put(&1, "rate_g_s", 0.5))})
  end

  test "accepts a rounded rate but rejects incompatible duration and rate" do
    [first | rest] = Baseline.recipe()["pours"]
    attrs = %{"pours" => [Map.merge(first, %{"duration_s" => 7, "rate_g_s" => 2.57}) | rest]}
    assert changeset(attrs).valid?

    attrs = %{"pours" => [Map.merge(first, %{"duration_s" => 6, "rate_g_s" => 4}) | rest]}
    assert %{pours: [%{rate_g_s: ["does not match grams and duration"]} | _]} = errors(attrs)
  end

  test "a named grinder can record its own setting and setting unit" do
    equipment =
      put_in(Baseline.recipe()["equipment"]["grinder"], %{
        "model" => "Another grinder",
        "setting" => 22,
        "unit" => "clicks"
      })["equipment"]

    assert changeset(%{"equipment" => equipment}).valid?
    invalid = put_in(equipment["grinder"]["unit"], nil)
    assert %{equipment: %{grinder: %{unit: [_message]}}} = errors(%{"equipment" => invalid})
  end

  test "known rate cannot imply a pour ending beyond the simulator range" do
    pour = %{"start_s" => 0, "grams" => 90, "duration_s" => nil, "rate_g_s" => 0.001}

    assert %{pours: ["known pour end time must not exceed 7200 seconds"]} =
             errors(%{"pours" => [pour]})

    assert changeset(%{"pours" => [Map.put(pour, "rate_g_s", nil)]}).valid?
  end

  defp changeset(overrides) do
    RecipeRevision.changeset(%RecipeRevision{}, Map.merge(Baseline.revision_attrs(), overrides))
  end

  defp errors(overrides), do: CoffeeLab.DataCase.errors_on(changeset(overrides))
end
