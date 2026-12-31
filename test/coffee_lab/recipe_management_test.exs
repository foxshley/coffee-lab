defmodule CoffeeLab.Recipes.ManagementTest do
  use CoffeeLab.DataCase, async: true
  alias CoffeeLab.Recipes
  alias CoffeeLab.Recipes.{Baseline, SaveReceipt}
  @moduletag :database

  defp input(slug, title \\ "A test recipe"),
    do: Baseline.recipe() |> Map.merge(%{"recipe_slug" => slug, "title" => title})

  test "create, exact canonical retry, append, historical read and latest search" do
    dto = input("phase-two")
    assert {:ok, saved} = Recipes.save_recipe("initial", dto, 0)
    assert saved["revision"] == 1
    assert is_number(saved["water_g"])
    assert saved["equipment"]["filter"] == nil
    retry = dto |> Map.put("coffee_g", 6.0) |> Map.put("revision", 999)
    assert {:ok, ^saved} = Recipes.save_recipe("initial", retry, 0)

    assert {:error, :request_conflict} =
             Recipes.save_recipe("initial", Map.put(dto, "title", "Changed"), 0)

    assert {:error, :revision_conflict} = Recipes.save_recipe("other", dto, 0)
    assert is_nil(Repo.get(SaveReceipt, "other"))

    changed = Map.put(dto, "title", "New title")
    assert {:ok, second} = Recipes.save_recipe("second", changed, 1)
    assert second["revision"] == 2
    assert {:ok, ^second} = Recipes.save_recipe("second", changed, 1)
    assert {:error, :revision_conflict} = Recipes.save_recipe("stale", changed, 1)
    assert is_nil(Repo.get(SaveReceipt, "stale"))
    assert {:ok, ^saved} = Recipes.get_recipe("phase-two", 1)
    assert {:ok, ^second} = Recipes.get_recipe("phase-two")
    assert {:ok, [^second, ^saved]} = Recipes.history("phase-two")
    assert Recipes.list_recipes(query: "new title", limit: 1) == [second]
    assert Recipes.list_recipes(query: "A test recipe") == []
    assert Recipes.list_recipes(query: "%") == []
    assert second in Recipes.list_recipes(query: "ud71")
  end

  test "Trash preserves history and idempotent receipts, reserves the slug and blocks new writes" do
    dto = input("recoverable-recipe")
    assert {:ok, first} = Recipes.save_recipe("trash-initial", dto, 0)
    revised = Map.put(dto, "title", "Updated recipe")
    assert {:ok, second} = Recipes.save_recipe("trash-revision", revised, 1)

    attrs = %{"tasting_notes" => "Original observation"}
    assert {:ok, brew} = CoffeeLab.Brews.log_brew("trash-brew", dto["recipe_slug"], 1, attrs)

    slug = dto["recipe_slug"]
    assert {:ok, trashed} = Recipes.trash_recipe(slug)
    assert trashed.trashed_at
    assert {:ok, ^trashed} = Recipes.trash_recipe(slug)
    assert Recipes.list_recipes(query: slug) == []
    assert Recipes.list_recipes(query: slug, trashed: true) == [second]
    assert {:error, :not_found} = Recipes.get_recipe(slug, 1)
    assert {:error, :not_found} = Recipes.history(slug)
    assert {:error, :not_found} = CoffeeLab.Brews.list_brews(slug)
    assert {:error, :not_found} = CoffeeLab.Brews.list_brews_page(slug, 1, 1)
    assert {:error, :recipe_trashed} = Recipes.save_recipe("trash-new", dto, 0)
    assert {:error, :recipe_trashed} = Recipes.save_recipe("trash-update", revised, 2)
    assert {:error, :recipe_trashed} = CoffeeLab.Brews.log_brew("trash-new-brew", slug, 2, attrs)
    assert {:ok, ^first} = Recipes.save_recipe("trash-initial", dto, 0)
    assert {:ok, ^second} = Recipes.save_recipe("trash-revision", revised, 1)
    assert {:ok, ^brew} = CoffeeLab.Brews.log_brew("trash-brew", slug, 1, attrs)
    assert Recipes.list_recipes(query: slug) == []
    assert {:ok, restored} = Recipes.restore_recipe(slug)
    refute restored.trashed_at
    assert {:ok, ^restored} = Recipes.restore_recipe(slug)
    assert {:ok, [^second, ^first]} = Recipes.history(slug)
    assert {:ok, [^brew]} = CoffeeLab.Brews.list_brews(slug)
    assert Recipes.list_recipes(query: slug, trashed: true) == []
  end

  test "server snapshot is optional and immutable across equipment switches" do
    dto = input("switchable-hardware")
    assert {:ok, old} = Recipes.save_recipe("legacy-hardware", dto, 0)
    refute Map.has_key?(old["equipment"], "server")
    explicit_nil_server = put_in(dto, ["equipment", "server"], nil)
    assert {:ok, ^old} = Recipes.save_recipe("legacy-hardware", explicit_nil_server, 0)

    revised =
      dto
      |> put_in(["equipment", "dripper", "model"], "Hario V60")
      |> put_in(["equipment", "server"], %{"model" => "Glass beaker"})

    assert {:ok, saved} = Recipes.save_recipe("new-hardware", revised, 1)
    assert saved["equipment"]["server"]["model"] == "Glass beaker"
    assert saved["equipment"]["dripper"]["model"] == "Hario V60"
    assert {:ok, ^saved} = Recipes.save_recipe("new-hardware", revised, 1)
    assert {:ok, ^old} = Recipes.get_recipe("switchable-hardware", 1)

    assert {:error, %Ecto.Changeset{}} =
             Recipes.save_recipe("empty-server", put_in(revised, ["equipment", "server"], %{}), 2)
  end

  test "optional water model snapshots persist per revision and participate in idempotency" do
    dto = input("simulation-replay")
    assert {:ok, first} = Recipes.save_recipe("sim-legacy", dto, 0)
    refute Map.has_key?(first, "simulation_snapshot")

    assert {:ok, ^first} =
             Recipes.save_recipe("sim-legacy", Map.put(dto, "simulation_snapshot", nil), 0)

    snapshot = %{
      "version" => "water-balance-v2",
      "overrides" => %{"particle_diameter_um" => 450, "agitation_resistance_delta" => -0.25}
    }

    revised = Map.put(dto, "simulation_snapshot", snapshot)

    assert {:ok, second} = Recipes.save_recipe("sim-saved", revised, 1)
    assert second["simulation_snapshot"] == snapshot

    equivalent =
      put_in(revised, ["simulation_snapshot", "overrides", "particle_diameter_um"], 450.0)

    assert {:ok, ^second} = Recipes.save_recipe("sim-saved", equivalent, 1)

    changed = put_in(revised, ["simulation_snapshot", "overrides", "particle_diameter_um"], 400)
    assert {:error, :request_conflict} = Recipes.save_recipe("sim-saved", changed, 1)
    assert {:ok, ^first} = Recipes.get_recipe("simulation-replay", 1)
    assert {:ok, ^second} = Recipes.get_recipe("simulation-replay", 2)

    for incorrect <- [
          %{"version" => "future-v9", "overrides" => %{}},
          %{"version" => "water-balance-v2", "overrides" => %{"tds" => 1.5}},
          %{"version" => "water-balance-v2", "overrides" => %{"max_tail_s" => 1801}},
          %{"version" => "water-balance-v2", "overrides" => %{"max_tail_s" => "3"}},
          %{"version" => "water-balance-v2"}
        ] do
      assert {:error, _} =
               Recipes.save_recipe(
                 "sim-invalid",
                 Map.put(dto, "simulation_snapshot", incorrect),
                 2
               )

      assert is_nil(Repo.get(SaveReceipt, "sim-invalid"))
    end

    assert {:ok, third} =
             Recipes.save_recipe("sim-reset", Map.put(dto, "simulation_snapshot", nil), 2)

    refute Map.has_key?(third, "simulation_snapshot")
    assert {:ok, ^second} = Recipes.get_recipe("simulation-replay", 2)
  end

  test "invalid payload leaves no receipt or partial recipe" do
    dto = input("rollback")

    assert {:error, %Ecto.Changeset{}} =
             Recipes.save_recipe("valid-later", Map.put(dto, "water_g", 91), 0)

    assert {:error, :not_found} = Recipes.get_recipe("rollback")
    assert is_nil(Repo.get(SaveReceipt, "valid-later"))
    assert {:ok, _} = Recipes.save_recipe("valid-later", dto, 0)
    assert {:error, :invalid_request} = Recipes.save_recipe("", dto, 1)

    assert {:error, {:invalid_recipe, %{path: "target_drawdown_s"}}} =
             Recipes.save_recipe("x", Map.put(dto, "target_drawdown_s", "bad"), 1)
  end
end
