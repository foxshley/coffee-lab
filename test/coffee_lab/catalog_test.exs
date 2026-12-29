defmodule CoffeeLab.CatalogTest do
  use CoffeeLab.DataCase, async: true
  alias CoffeeLab.{Catalog, Recipes}
  @moduletag :database

  test "catalog retains optional fields, filters kind and does not mutate a saved recipe" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "catalog-snapshot")
    assert {:ok, saved} = Recipes.save_recipe("catalog-request", dto, 0)
    assert {:ok, bean} = Catalog.create_bean(%{"name" => "Example bean", "origin" => "Java"})
    assert bean.roaster == nil
    assert [^bean] = Catalog.list_beans()

    assert {:ok, grinder} =
             Catalog.create_equipment(%{
               "kind" => "grinder",
               "model" => "Timemore S5 Pro",
               "setting_unit" => "clicks"
             })

    assert {:ok, dripper} = Catalog.create_equipment(%{"kind" => "dripper", "model" => "UD71"})

    assert {:ok, server} =
             Catalog.create_equipment(%{"kind" => "server", "model" => "Glass carafe"})

    assert [^server] = Catalog.list_equipment(:server)
    assert [^grinder] = Catalog.list_equipment(:grinder)
    assert [^dripper] = Catalog.list_equipment("dripper")
    assert {:ok, ^saved} = Recipes.get_recipe("catalog-snapshot")

    assert {:error, %Ecto.Changeset{}} =
             Catalog.create_equipment(%{"kind" => "grinder", "model" => "Timemore S5 Pro"})

    assert {:error, %Ecto.Changeset{}} =
             Catalog.create_equipment(%{
               "kind" => "filter",
               "model" => "Paper",
               "setting_unit" => "clicks"
             })

    assert {:error, %Ecto.Changeset{}} = Catalog.create_bean(%{"name" => ""})
  end
end
