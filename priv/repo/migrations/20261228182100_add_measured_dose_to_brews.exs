defmodule CoffeeLab.Repo.Migrations.AddMeasuredDoseToBrews do
  use Ecto.Migration

  def change do
    alter table(:brews) do
      add :actual_dose_g, :decimal
    end

    create constraint(:brews, :valid_measured_dose,
             check: "actual_dose_g IS NULL OR actual_dose_g > 0"
           )

    create constraint(:brews, :bounded_measured_extraction,
             check:
               "actual_dose_g IS NULL OR beverage_g IS NULL OR tds_percent IS NULL OR beverage_g * tds_percent <= actual_dose_g * 100"
           )
  end
end
