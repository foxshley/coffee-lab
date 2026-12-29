defmodule CoffeeLab.Catalog.Equipment do
  @moduledoc "Named equipment preset. Recipe revisions store their own copy of equipment facts."
  use Ecto.Schema
  import Ecto.Changeset

  schema "catalog_equipment" do
    field :kind, Ecto.Enum, values: [:grinder, :dripper, :filter, :server]
    field :model, :string
    field :setting_unit, :string
    timestamps(type: :utc_datetime)
  end

  def changeset(equipment, attrs) do
    changeset =
      equipment
      |> cast(attrs, [:kind, :model, :setting_unit])
      |> validate_required([:kind, :model])
      |> validate_length(:model, max: 120)
      |> validate_length(:setting_unit, max: 40)
      |> unique_constraint([:kind, :model])

    if get_field(changeset, :kind) != :grinder and get_field(changeset, :setting_unit),
      do: add_error(changeset, :setting_unit, "is only used for a grinder"),
      else: changeset
  end
end
