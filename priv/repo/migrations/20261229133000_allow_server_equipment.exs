defmodule CoffeeLab.Repo.Migrations.AllowServerEquipment do
  use Ecto.Migration

  def up do
    drop constraint(:catalog_equipment, :valid_equipment_kind)

    create constraint(:catalog_equipment, :valid_equipment_kind,
             check: "kind IN ('grinder','dripper','filter','server')"
           )
  end

  def down do
    drop constraint(:catalog_equipment, :valid_equipment_kind)

    create constraint(:catalog_equipment, :valid_equipment_kind,
             check: "kind IN ('grinder','dripper','filter')"
           )
  end
end
