defmodule CoffeeLab.Recipes.RecipeRevision do
  @moduledoc "Validated brew inputs as known at the time the revision was created."

  use Ecto.Schema
  import Ecto.Changeset

  alias CoffeeLab.Recipes.{Contract, Equipment, Pour, Recipe}

  schema "recipe_revisions" do
    belongs_to :recipe, Recipe
    field :number, :integer
    field :title, :string
    field :bean, :string
    field :coffee_g, :decimal
    field :water_g, :decimal
    field :temp_c, :decimal
    field :simulation_snapshot, :map
    field :target_drawdown_min_s, :integer
    field :target_drawdown_max_s, :integer

    embeds_one :equipment, Equipment
    embeds_many :pours, Pour

    timestamps(type: :utc_datetime, updated_at: false)
  end

  # Server-owned recipe_id and number are set by the context, never cast from input.
  def changeset(revision, attrs) do
    revision
    |> cast(attrs, [
      :title,
      :bean,
      :coffee_g,
      :water_g,
      :temp_c,
      :simulation_snapshot,
      :target_drawdown_min_s,
      :target_drawdown_max_s
    ])
    |> validate_required([:title, :coffee_g, :water_g, :temp_c])
    |> validate_length(:title, max: 120)
    |> validate_length(:bean, max: 120)
    |> Contract.precision([:coffee_g, :water_g, :temp_c])
    |> validate_number(:coffee_g,
      greater_than_or_equal_to: Decimal.new("0.000001"),
      less_than_or_equal_to: 1000
    )
    |> validate_number(:water_g,
      greater_than_or_equal_to: Decimal.new("0.000001"),
      less_than_or_equal_to: 5000
    )
    |> validate_number(:temp_c, greater_than_or_equal_to: 0, less_than_or_equal_to: 100)
    |> validate_number(:target_drawdown_min_s,
      greater_than_or_equal_to: 0,
      less_than_or_equal_to: 3600
    )
    |> validate_number(:target_drawdown_max_s,
      greater_than_or_equal_to: 0,
      less_than_or_equal_to: 3600
    )
    |> cast_embed(:equipment, required: true)
    |> cast_embed(:pours, required: true)
    |> CoffeeLab.Recipes.SimulationSnapshot.validate_changeset()
    |> validate_drawdown()
    |> validate_pours()
    |> assoc_constraint(:recipe)
    |> unique_constraint([:recipe_id, :number])
  end

  defp validate_drawdown(changeset) do
    case {get_field(changeset, :target_drawdown_min_s),
          get_field(changeset, :target_drawdown_max_s)} do
      {nil, nil} ->
        changeset

      {min, max} when is_integer(min) and is_integer(max) and min <= max ->
        changeset

      _invalid ->
        add_error(
          changeset,
          :target_drawdown_max_s,
          "must form an ordered range with the minimum"
        )
    end
  end

  defp validate_pours(%{valid?: false} = changeset), do: changeset

  defp validate_pours(changeset) do
    pours = get_field(changeset, :pours)
    sum = Enum.reduce(pours, Decimal.new(0), &Decimal.add(&1.grams, &2))
    starts_ordered? = pours |> Enum.chunk_every(2, 1, :discard) |> Enum.all?(&ordered?/1)
    known_end_bounded? = Enum.all?(pours, &known_end_bounded?/1)

    changeset
    |> require_pours(
      Decimal.equal?(sum, get_field(changeset, :water_g)),
      "must sum to the water target"
    )
    |> require_pours(starts_ordered?, "must be ordered by start time without overlap")
    |> require_pours(known_end_bounded?, "known pour end time must not exceed 7200 seconds")
    |> require_pours(length(pours) <= 30, "must contain at most 30 pours")
  end

  defp known_end_bounded?(pour), do: ends_by?(pour, Decimal.new(7200))

  defp ordered?([first, second]) do
    Decimal.compare(first.start_s, second.start_s) == :lt and ends_by?(first, second.start_s)
  end

  # Compare by multiplication rather than dividing a decimal rate, which
  # introduces rounding at an interval boundary.
  defp ends_by?(%Pour{} = pour, deadline) do
    gap = Decimal.sub(deadline, pour.start_s)

    case pour do
      %Pour{duration_s: %Decimal{} = duration} ->
        Decimal.compare(duration, gap) != :gt

      %Pour{rate_g_s: %Decimal{} = rate, grams: grams} ->
        Decimal.compare(grams, Decimal.mult(gap, rate)) != :gt

      _ ->
        true
    end
  end

  defp require_pours(changeset, true, _message), do: changeset
  defp require_pours(changeset, false, message), do: add_error(changeset, :pours, message)
end
