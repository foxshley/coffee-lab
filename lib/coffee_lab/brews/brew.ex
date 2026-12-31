defmodule CoffeeLab.Brews.Brew do
  @moduledoc "A recorded brew, tied to one immutable recipe revision; measurements stay optional."
  use Ecto.Schema
  import Ecto.Changeset
  alias CoffeeLab.Brews.Observation
  alias CoffeeLab.Recipes.{Recipe, RecipeRevision}

  schema "brews" do
    belongs_to :recipe, Recipe
    belongs_to :recipe_revision, RecipeRevision
    field :revision_number, :integer
    field :dose_g, :decimal
    field :actual_dose_g, :decimal
    field :actual_water_g, :decimal
    field :actual_temp_c, :decimal
    field :surface_clear_s, :decimal
    field :beverage_at_s, :decimal
    field :measured_pours, {:array, :map}
    field :scale_trace, :map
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

  @recorded_fields [
    :started_at,
    :elapsed_seconds,
    :actual_dose_g,
    :beverage_g,
    :tds_percent,
    :tasting_notes,
    :rating
  ]

  def changeset(brew, attrs) do
    fields = @recorded_fields ++ Observation.fields()
    allowed = Enum.map(fields, &Atom.to_string/1)

    keys =
      Enum.map(Map.keys(attrs), fn
        key when is_atom(key) -> Atom.to_string(key)
        key -> key
      end)

    if Enum.all?(keys, &(&1 in allowed)) and length(keys) == length(Enum.uniq(keys)) do
      normalized = Map.new(attrs, fn {key, value} -> {to_string(key), value} end)
      validate_fields(brew, normalized, fields)
    else
      brew |> change() |> add_error(:tasting_notes, "unknown or duplicate observation field")
    end
  end

  defp validate_fields(brew, attrs, fields) do
    brew
    |> cast(attrs, fields)
    |> validate_number(:elapsed_seconds, greater_than: 0, less_than_or_equal_to: 86_400)
    |> validate_number(:actual_dose_g, greater_than: 0, less_than_or_equal_to: 1000)
    |> validate_number(:beverage_g, greater_than: 0, less_than_or_equal_to: 5000)
    |> validate_number(:tds_percent, greater_than_or_equal_to: 0, less_than_or_equal_to: 100)
    |> validate_number(:rating, greater_than_or_equal_to: 1, less_than_or_equal_to: 5)
    |> validate_length(:tasting_notes, max: 4000)
    |> Observation.validate()
    |> validate_recorded_fact()
    |> validate_measured_extraction()
    |> check_constraint(:actual_dose_g, name: :valid_measured_dose)
    |> check_constraint(:actual_water_g, name: :valid_observation_details)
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

    details = Enum.map(Observation.fields(), &Map.get(brew, &1))

    # Preserve the receipts from earlier releases. A newly submitted observation
    # with none of the extended measurements has exactly the old identity.
    fields =
      if Enum.all?(details, &is_nil/1),
        do: fields,
        else: fields ++ Enum.map(details, &Observation.canonical/1)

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
         ] ++ Observation.fields(),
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
