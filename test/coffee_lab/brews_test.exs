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
end
