defmodule CoffeeLab.Recipes.Baseline do
  @moduledoc "The versioned UD71 reference recipe, independent of optional simulation inputs."

  alias CoffeeLab.Recipes.RecipeRevision

  @path Path.expand("../../../priv/recipes/ud71_v1.json", __DIR__)
  @external_resource @path
  @fixture @path |> File.read!() |> Jason.decode!()

  def recipe, do: Map.put(@fixture, "schema_version", CoffeeLab.Recipes.Contract.version())

  def revision_attrs do
    %{"target_drawdown_s" => %{"min" => min, "max" => max}} = @fixture

    @fixture
    |> Map.drop(["recipe_slug", "revision", "target_drawdown_s"])
    |> Map.merge(%{"target_drawdown_min_s" => min, "target_drawdown_max_s" => max})
  end

  def validate, do: RecipeRevision.changeset(%RecipeRevision{}, revision_attrs())
end
