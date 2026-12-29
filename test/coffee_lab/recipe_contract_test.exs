defmodule CoffeeLab.Recipes.ContractTest do
  use ExUnit.Case, async: true

  alias CoffeeLab.Recipes.{Baseline, Contract, RecipeRevision, Serializer}

  test "legacy and explicit v1 inputs produce the same canonical receipt" do
    legacy = Map.delete(Baseline.recipe(), "schema_version")
    explicit = Map.put(legacy, "schema_version", 1)
    {:ok, a} = Serializer.attrs(legacy)
    {:ok, b} = Serializer.attrs(explicit)
    assert a == b

    assert {:ok, revision} =
             Ecto.Changeset.apply_action(RecipeRevision.changeset(%RecipeRevision{}, a), :insert)

    dto = Serializer.dto(legacy["recipe_slug"], revision)
    assert dto["schema_version"] == 1
    assert {:ok, serialized_attrs} = Serializer.attrs(Map.delete(dto, "revision"))
    assert RecipeRevision.changeset(%RecipeRevision{}, serialized_attrs).valid?

    assert Serializer.digest(legacy["recipe_slug"], revision, 0) ==
             Serializer.digest(legacy["recipe_slug"], revision, 0)
  end

  test "unsupported and malformed fields are not silently discarded" do
    source = Baseline.recipe()

    cases = [
      {Map.put(source, "audit", true), "recipe"},
      {Map.put(source, "schema_version", 2), "schema_version"},
      {put_in(source, ["equipment", "dripper", "color"], "blue"), "equipment.dripper"},
      {put_in(source, ["equipment", "grinder", "setting"], "Infinity"),
       "equipment.grinder.setting"},
      {put_in(source, ["equipment", "server"], []), "equipment.server"},
      {put_in(source, ["pours"], [%{"grams" => true}]), "pours[0].grams"},
      {put_in(source, ["target_drawdown_s", "bogus"], 1), "target_drawdown_s"}
    ]

    for {dto, path} <- cases do
      assert {:error, {:invalid_recipe, %{path: ^path}}} = Serializer.attrs(dto)
    end
  end

  test "exact fractional mass totals and upper bounds remain editable" do
    source =
      Baseline.recipe()
      |> Map.put("coffee_g", 1000)
      |> Map.put("water_g", 5000)
      |> Map.put("pours", [
        %{"start_s" => 3600, "grams" => 5000, "duration_s" => 3600, "rate_g_s" => nil}
      ])

    assert {:ok, attrs} = Serializer.attrs(source)
    assert RecipeRevision.changeset(%RecipeRevision{}, attrs).valid?

    fractional =
      source
      |> Map.put("water_g", 90.400001)
      |> Map.put("pours", [
        %{"start_s" => 0, "grams" => 18.08},
        %{"start_s" => 30, "grams" => 36.16},
        %{"start_s" => 60, "grams" => 36.160001}
      ])

    {:ok, attrs} = Serializer.attrs(fractional)
    assert RecipeRevision.changeset(%RecipeRevision{}, attrs).valid?

    for value <- [90.4000001, 5000.000001, 0.0000001] do
      {:ok, attrs} = Serializer.attrs(Map.put(fractional, "water_g", value))
      refute RecipeRevision.changeset(%RecipeRevision{}, attrs).valid?
    end
  end

  test "MCP advertises nested strict recipe shapes, decimal bounds and version" do
    schema = CoffeeLab.MCP.Tools.SaveRecipe.input_schema()
    recipe = schema["properties"]["recipe"]
    assert recipe["additionalProperties"] == false
    assert recipe["properties"]["schema_version"]["const"] == Contract.version()
    assert recipe["properties"]["pours"]["items"]["additionalProperties"] == false
    assert recipe["properties"]["water_g"]["anyOf"] |> hd() |> Map.get("maximum") == 5000
    assert "coffee_g" in recipe["required"]
    refute "schema_version" in recipe["required"]
  end
end
