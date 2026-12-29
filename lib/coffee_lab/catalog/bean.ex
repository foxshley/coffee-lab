defmodule CoffeeLab.Catalog.Bean do
  @moduledoc "A reusable bean preset, independent of historical recipe snapshots."
  use Ecto.Schema
  import Ecto.Changeset

  schema "catalog_beans" do
    field :name, :string
    field :roaster, :string
    field :origin, :string
    field :process, :string
    field :roast, :string
    timestamps(type: :utc_datetime)
  end

  def changeset(bean, attrs) do
    bean
    |> cast(attrs, [:name, :roaster, :origin, :process, :roast])
    |> validate_required([:name])
    |> validate_length(:name, max: 120)
    |> validate_length(:roaster, max: 120)
    |> validate_length(:origin, max: 120)
    |> validate_length(:process, max: 120)
    |> validate_length(:roast, max: 120)
  end
end
