defmodule CoffeeLab.Repo.Migrations.AddObservationDetailsToBrews do
  use Ecto.Migration

  def change do
    alter table(:brews) do
      add :actual_water_g, :decimal
      add :actual_temp_c, :decimal
      add :surface_clear_s, :decimal
      add :beverage_at_s, :decimal
      add :measured_pours, {:array, :map}
      add :scale_trace, :map
    end

    create constraint(:brews, :valid_observation_details,
             check: """
             (actual_water_g IS NULL OR actual_water_g > 0 AND actual_water_g <= 5000) AND
             (actual_temp_c IS NULL OR actual_temp_c BETWEEN 0 AND 100) AND
             (surface_clear_s IS NULL OR surface_clear_s BETWEEN 0 AND 86400) AND
             (beverage_at_s IS NULL OR beverage_at_s BETWEEN 0 AND 86400)
             """
           )
  end
end
