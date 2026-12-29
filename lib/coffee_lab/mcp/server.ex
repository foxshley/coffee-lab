defmodule CoffeeLab.MCP.Server do
  @moduledoc false
  use Anubis.Server,
    name: "Coffee Lab local recipe library",
    version: "0.1.0",
    capabilities: [:tools]

  component(CoffeeLab.MCP.Tools.ListRecipes)
  component(CoffeeLab.MCP.Tools.GetRecipe)
  component(CoffeeLab.MCP.Tools.SaveRecipe)
end
