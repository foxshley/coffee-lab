defmodule CoffeeLab.Recipes.Pour do
  @moduledoc "One pour. Seconds are relative to brew start; grams are incremental."

  use Ecto.Schema
  import Ecto.Changeset

  # Unit recording is intentionally independent of simulation defaults.
  @primary_key false
  embedded_schema do
    field :start_s, :decimal
    field :grams, :decimal
    field :duration_s, :decimal
    field :rate_g_s, :decimal
    field :agitation, Ecto.Enum, values: [:none, :minimal, :swirl, :stir]
  end

  # Allow a rounded decimal rate (for example, 3.33 g/s over 3 seconds).
  @mass_tolerance_g Decimal.new("0.1")

  def changeset(pour, attrs) do
    pour
    |> cast(attrs, [:start_s, :grams, :duration_s, :rate_g_s, :agitation])
    |> validate_required([:start_s, :grams])
    |> CoffeeLab.Recipes.Contract.precision([:start_s, :grams, :duration_s, :rate_g_s])
    |> validate_number(:start_s, greater_than_or_equal_to: 0, less_than_or_equal_to: 3600)
    |> validate_number(:grams,
      greater_than_or_equal_to: Decimal.new("0.000001"),
      less_than_or_equal_to: 5000
    )
    |> validate_number(:duration_s,
      greater_than_or_equal_to: Decimal.new("0.000001"),
      less_than_or_equal_to: 3600
    )
    |> validate_number(:rate_g_s,
      greater_than_or_equal_to: Decimal.new("0.000001"),
      less_than_or_equal_to: 500
    )
    |> validate_rate()
  end

  defp validate_rate(%{valid?: false} = changeset), do: changeset

  defp validate_rate(changeset) do
    case {get_field(changeset, :duration_s), get_field(changeset, :rate_g_s)} do
      {%Decimal{} = duration, %Decimal{} = rate} ->
        error =
          rate
          |> Decimal.mult(duration)
          |> Decimal.sub(get_field(changeset, :grams))
          |> Decimal.abs()

        if Decimal.compare(error, @mass_tolerance_g) == :gt,
          do: add_error(changeset, :rate_g_s, "does not match grams and duration"),
          else: changeset

      _missing ->
        changeset
    end
  end
end
