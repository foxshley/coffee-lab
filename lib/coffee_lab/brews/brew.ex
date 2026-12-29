defmodule CoffeeLab.Brews.Brew do
  @moduledoc "A recorded brew, tied to one immutable recipe revision; measurements stay optional."
  use Ecto.Schema
  import Ecto.Changeset
  alias CoffeeLab.Recipes.{Recipe, RecipeRevision}

  schema "brews" do
    belongs_to :recipe, Recipe
    belongs_to :recipe_revision, RecipeRevision
    field :revision_number, :integer
    field :dose_g, :decimal
    field :actual_dose_g, :decimal
    field :started_at, :utc_datetime
    field :elapsed_seconds, :integer
    field :beverage_g, :decimal
    field :tds_percent, :decimal
    field :tasting_notes, :string
    field :rating, :integer
    field :request_id, :string
    field :request_digest, :string
    timestamps(type: :utc_datetime, updated_at: false)
  end

  def changeset(brew, attrs) do
    brew
    |> cast(attrs, [
      :started_at,
      :elapsed_seconds,
      :actual_dose_g,
      :beverage_g,
      :tds_percent,
      :tasting_notes,
      :rating
    ])
    |> validate_number(:elapsed_seconds, greater_than: 0, less_than_or_equal_to: 86_400)
    |> validate_number(:actual_dose_g, greater_than: 0, less_than_or_equal_to: 1000)
    |> validate_number(:beverage_g, greater_than: 0, less_than_or_equal_to: 5000)
    |> validate_number(:tds_percent, greater_than_or_equal_to: 0, less_than_or_equal_to: 100)
    |> validate_number(:rating, greater_than_or_equal_to: 1, less_than_or_equal_to: 5)
    |> validate_length(:tasting_notes, max: 4000)
    |> validate_recorded_fact()
    |> validate_measured_extraction()
    |> check_constraint(:actual_dose_g, name: :valid_measured_dose)
    |> check_constraint(:tds_percent, name: :bounded_measured_extraction)
    |> assoc_constraint(:recipe)
    |> assoc_constraint(:recipe_revision)
  end

  @doc "Stable digest of typed observation fields and the immutable revision identity."
  def digest(%__MODULE__{} = brew) do
    fields = [
      brew.recipe_revision_id,
      brew.started_at,
      brew.elapsed_seconds,
      brew.actual_dose_g,
      brew.beverage_g,
      brew.tds_percent,
      brew.tasting_notes,
      brew.rating
    ]

    fields
    |> Enum.map(fn
      %Decimal{} = value -> Decimal.to_string(Decimal.normalize(value), :normal)
      %DateTime{} = value -> DateTime.to_iso8601(value)
      value -> value
    end)
    |> Jason.encode!()
    |> then(&:crypto.hash(:sha256, &1))
    |> Base.encode16(case: :lower)
  end

  defp validate_recorded_fact(changeset) do
    if Enum.all?(
         [
           :started_at,
           :elapsed_seconds,
           :actual_dose_g,
           :beverage_g,
           :tds_percent,
           :tasting_notes,
           :rating
         ],
         &is_nil(get_field(changeset, &1))
       ),
       do: add_error(changeset, :tasting_notes, "record at least one actual observation"),
       else: changeset
  end

  defp validate_measured_extraction(%{valid?: false} = changeset), do: changeset

  defp validate_measured_extraction(changeset) do
    case Enum.map([:actual_dose_g, :beverage_g, :tds_percent], &get_field(changeset, &1)) do
      [%Decimal{} = dose, %Decimal{} = beverage, %Decimal{} = tds] ->
        if Decimal.compare(Decimal.mult(beverage, tds), Decimal.mult(dose, 100)) == :gt,
          do:
            add_error(
              changeset,
              :tds_percent,
              "implies more than 100% extraction; verify actual dose, beverage mass and TDS"
            ),
          else: changeset

      _ ->
        changeset
    end
  end
end
