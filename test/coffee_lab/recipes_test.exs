defmodule CoffeeLab.RecipesTest do
  use CoffeeLab.DataCase, async: true

  alias CoffeeLab.Recipes
  alias CoffeeLab.Recipes.Baseline

  @moduletag :database

  test "creates and reads a recipe plus its validated revision atomically" do
    assert {:error, _changeset} =
             Recipes.create_recipe(
               "bad-recipe",
               Map.put(Baseline.revision_attrs(), "water_g", 91)
             )

    assert is_nil(Recipes.get_recipe_by_slug("bad-recipe"))

    assert {:ok, {recipe, revision}} =
             Recipes.create_recipe("good-recipe", Baseline.revision_attrs())

    assert revision.number == 1
    assert Recipes.get_recipe_by_slug("good-recipe").id == recipe.id
    assert loaded = Recipes.get_revision(recipe.id, 1)
    assert loaded.equipment.dripper.model == "UD71"
    assert loaded.equipment.filter == nil
    assert Enum.map(loaded.pours, &Decimal.to_integer(&1.grams)) == [18, 36, 36]
    assert Enum.map(loaded.pours, & &1.agitation) == [:minimal, :minimal, :minimal]
  end

  test "appends new revisions without changing history and rejects a stale writer" do
    assert {:ok, {recipe, _revision}} =
             Recipes.create_recipe("append-only", Baseline.revision_attrs())

    assert {:ok, revision_two} =
             Recipes.append_revision(
               recipe.id,
               1,
               Map.put(Baseline.revision_attrs(), "title", "v2")
             )

    assert revision_two.number == 2
    assert Recipes.get_revision(recipe.id, 1).title == "Sweet & Silky"
    assert Recipes.get_revision(recipe.id, 2).title == "v2"

    assert {:error, :revision_conflict} =
             Recipes.append_revision(recipe.id, 1, Baseline.revision_attrs())

    assert is_nil(Recipes.get_revision(recipe.id, 3))
  end
end
