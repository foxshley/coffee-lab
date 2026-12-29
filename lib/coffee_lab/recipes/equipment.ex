defmodule CoffeeLab.Recipes.Equipment do
  @moduledoc "Equipment is snapshotted per revision, not joined to mutable catalog entries."

  use Ecto.Schema
  import Ecto.Changeset

  @primary_key false
  embedded_schema do
    embeds_one :grinder, Grinder, primary_key: false do
      field :model, :string
      field :setting, :decimal
      field :unit, :string
    end

    embeds_one :dripper, Dripper, primary_key: false do
      field :model, :string
    end

    embeds_one :server, Server, primary_key: false do
      field :model, :string
    end

    embeds_one :filter, Filter, primary_key: false do
      field :model, :string
    end
  end

  def changeset(equipment, attrs) do
    equipment
    |> cast(attrs, [])
    |> cast_embed(:grinder, with: &grinder_changeset/2)
    |> cast_embed(:dripper, with: &model_changeset/2, required: true)
    |> cast_embed(:filter, with: &model_changeset/2)
    |> cast_embed(:server, with: &model_changeset/2)
  end

  defp grinder_changeset(grinder, attrs) do
    grinder
    |> cast(attrs, [:model, :setting, :unit])
    |> validate_required([:model])
    |> validate_length(:model, max: 120)
    |> validate_length(:unit, max: 40)
    |> CoffeeLab.Recipes.Contract.precision([:setting])
    |> validate_number(:setting, greater_than_or_equal_to: 0, less_than_or_equal_to: 10_000)
    |> validate_setting_unit()
  end

  defp validate_setting_unit(changeset) do
    case {get_field(changeset, :setting), get_field(changeset, :unit)} do
      {nil, nil} -> changeset
      {nil, _unit} -> add_error(changeset, :setting, "is required when a unit is set")
      {_setting, nil} -> add_error(changeset, :unit, "is required when a setting is set")
      _both -> changeset
    end
  end

  defp model_changeset(item, attrs) do
    item
    |> cast(attrs, [:model])
    |> validate_required([:model])
    |> validate_length(:model, max: 120)
  end
end
