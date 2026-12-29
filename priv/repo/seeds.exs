alias CoffeeLab.Recipes
alias CoffeeLab.Recipes.Baseline

%{"recipe_slug" => slug} = Baseline.recipe()

unless Recipes.get_recipe_by_slug(slug) do
  {:ok, _recipe_and_revision} = Recipes.create_recipe(slug, Baseline.revision_attrs())
end
