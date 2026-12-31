defmodule CoffeeLab.BrewsTest do
  use CoffeeLab.DataCase, async: true
  alias CoffeeLab.{Brews, Recipes}
  @moduletag :database

  test "stores actual observations against the original recipe revision and computes measured extraction only" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "brew-history")
    assert {:ok, _} = Recipes.save_recipe("brew-initial", dto, 0)
    assert {:ok, _} = Recipes.save_recipe("brew-next", Map.put(dto, "coffee_g", 8), 1)

    assert {:ok, first} =
             Brews.log_brew("brew-history", 1, %{
               "started_at" => "2026-12-28T12:00:00Z",
               "elapsed_seconds" => 146,
               "actual_dose_g" => 6,
               "beverage_g" => 78,
               "tds_percent" => 1.5,
               "rating" => 4,
               "tasting_notes" => "Sweet"
             })

    assert first.revision_number == 1
    assert Decimal.equal?(first.dose_g, 6)
    assert Decimal.equal?(Brews.extraction_yield(first), Decimal.new("19.5"))

    assert {:ok, second} =
             Brews.log_brew("brew-history", 2, %{"tasting_notes" => "Different cup"})

    assert second.started_at == nil
    assert second.elapsed_seconds == nil
    assert second.actual_dose_g == nil
    assert second.beverage_g == nil
    assert second.tds_percent == nil
    assert second.rating == nil
    assert Decimal.equal?(second.dose_g, 8)
    assert Brews.extraction_yield(second) == nil
    assert {:ok, [latest, earliest]} = Brews.list_brews("brew-history")
    assert latest.id == second.id and earliest.id == first.id
    assert {:error, :not_found} = Brews.log_brew("brew-history", 3, %{"rating" => 4})
  end

  test "rejects invalid observations without creating a fake record" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "bad-observation")
    assert {:ok, _} = Recipes.save_recipe("bad-observation-initial", dto, 0)
    assert {:error, %Ecto.Changeset{}} = Brews.log_brew("bad-observation", 1, %{})

    assert {:error, %Ecto.Changeset{}} =
             Brews.log_brew("bad-observation", 1, %{
               "elapsed_seconds" => -1,
               "beverage_g" => 0,
               "tds_percent" => 101,
               "rating" => 6
             })

    assert {:error, changeset} =
             Brews.log_brew("bad-observation", 1, %{
               "actual_dose_g" => 1,
               "beverage_g" => 78,
               "tds_percent" => 1.5
             })

    assert %{tds_percent: [_]} = errors_on(changeset)
    assert {:ok, []} = Brews.list_brews("bad-observation")

    assert {:ok, missing_dose} =
             Brews.log_brew("bad-observation", 1, %{
               "beverage_g" => 78,
               "tds_percent" => 1.5
             })

    assert missing_dose.actual_dose_g == nil
    assert Brews.extraction_yield(missing_dose) == nil
  end

  test "durable attempt identity replays the original observation and rejects conflicting reuse" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "idempotent-brew")
    assert {:ok, _} = Recipes.save_recipe("idempotent-brew-initial", dto, 0)
    assert {:ok, _} = Recipes.save_recipe("idempotent-brew-next", dto, 1)
    attrs = %{"actual_dose_g" => "6.00", "beverage_g" => "78.0", "tds_percent" => "1.50"}

    assert {:ok, first} = Brews.log_brew("stable-attempt", "idempotent-brew", 1, attrs)

    assert {:ok, same} =
             Brews.log_brew(
               "stable-attempt",
               "idempotent-brew",
               1,
               Map.put(attrs, "actual_dose_g", 6)
             )

    assert first.id == same.id

    assert {:error, :request_conflict} =
             Brews.log_brew(
               "stable-attempt",
               "idempotent-brew",
               1,
               Map.put(attrs, "tds_percent", 2)
             )

    assert {:error, :request_conflict} =
             Brews.log_brew("stable-attempt", "idempotent-brew", 2, attrs)

    assert {:error, %Ecto.Changeset{}} =
             Brews.log_brew("correctable-attempt", "idempotent-brew", 1, %{"rating" => 99})

    assert {:ok, corrected} =
             Brews.log_brew("correctable-attempt", "idempotent-brew", 1, %{"rating" => 4})

    assert {:ok, [latest, original]} = Brews.list_brews("idempotent-brew")
    assert latest.id == corrected.id and original.id == first.id
  end

  test "stores complete measured pours and classified scale trace without fabricating unknown facts" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "measured-brew")
    assert {:ok, _} = Recipes.save_recipe("measured-recipe", dto, 0)

    attrs = %{
      "actual_dose_g" => "10.2",
      "actual_water_g" => "151.2",
      "actual_temp_c" => "87",
      "surface_clear_s" => "112",
      "beverage_at_s" => "115",
      "beverage_g" => "129.4",
      "measured_pours" => [
        %{"start_s" => 0, "duration_s" => 4.2, "grams" => 20},
        %{"start_s" => 30, "duration_s" => 20, "grams" => 131.2, "agitation" => "swirl"}
      ],
      "scale_trace" => %{
        "kind" => "scale_load",
        "samples" => [%{"time_s" => 0, "grams" => -0.1}, %{"time_s" => 4.2, "grams" => 20}]
      }
    }

    assert {:ok, first} = Brews.log_brew("measured-attempt", "measured-brew", 1, attrs)
    assert Decimal.equal?(first.actual_water_g, Decimal.new("151.2"))
    assert first.measured_pours == attrs["measured_pours"]
    assert first.scale_trace == attrs["scale_trace"]
    assert first.tds_percent == nil
    assert {:ok, replay} = Brews.log_brew("measured-attempt", "measured-brew", 1, attrs)
    assert replay.id == first.id

    assert {:error, :request_conflict} =
             Brews.log_brew(
               "measured-attempt",
               "measured-brew",
               1,
               Map.put(attrs, "actual_water_g", "151.2") |> Map.put("actual_temp_c", "88")
             )

    assert {:ok, [saved]} = Brews.list_brews("measured-brew")
    assert saved.measured_pours == first.measured_pours

    invalid = [
      %{"surface_clear_s" => "49"},
      %{"beverage_at_s" => "49.999999"},
      %{"actual_temp_c" => "101"},
      %{"actual_water_g" => "0"},
      %{
        "measured_pours" => [
          %{"start_s" => 0, "duration_s" => 10, "grams" => 20},
          %{"start_s" => 9, "duration_s" => 1, "grams" => 5}
        ]
      },
      %{
        "scale_trace" => %{
          "kind" => "water_input",
          "samples" => [%{"time_s" => 0, "grams" => -1}]
        }
      }
    ]

    for values <- invalid do
      assert {:error, %Ecto.Changeset{}} =
               Brews.log_brew("measured-brew", 1, Map.merge(attrs, values))
    end

    assert {:ok, [_]} = Brews.list_brews("measured-brew")
  end

  test "shared observation fixtures validate identically in both adapters" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "observation-vectors")
    assert {:ok, _} = Recipes.save_recipe("observation-fixture-recipe", dto, 0)
    vectors = File.read!("test/fixtures/brew-observations.json") |> Jason.decode!()

    for fixture <- vectors["valid"] do
      assert {:ok, _} =
               Brews.log_brew(
                 "observation-vectors",
                 1,
                 Map.merge(vectors["base"], fixture["changes"])
               ),
             fixture["name"]
    end

    for fixture <- vectors["invalid"] do
      assert {:error, %Ecto.Changeset{}} =
               Brews.log_brew(
                 "observation-vectors",
                 1,
                 Map.merge(vectors["base"], fixture["changes"])
               ),
             fixture["name"]
    end
  end

  test "legacy digest stays valid even after new measurement columns are introduced" do
    dto = Recipes.baseline() |> Map.put("recipe_slug", "legacy-brew")
    assert {:ok, _} = Recipes.save_recipe("legacy-recipe", dto, 0)
    attrs = %{"beverage_g" => 72, "actual_dose_g" => 5, "tds_percent" => "1.2"}
    assert {:ok, legacy} = Brews.log_brew("legacy-attempt", "legacy-brew", 1, attrs)

    old_digest =
      [legacy.recipe_revision_id, nil, nil, "5", "72", "1.2", nil, nil]
      |> Jason.encode!()
      |> then(&:crypto.hash(:sha256, &1))
      |> Base.encode16(case: :lower)

    assert legacy.request_digest == old_digest

    assert {:ok, same} =
             Brews.log_brew(
               "legacy-attempt",
               "legacy-brew",
               1,
               Map.put(attrs, "actual_water_g", nil)
             )

    assert same.id == legacy.id
  end
end
