defmodule CoffeeLab.MCP.Result do
  @moduledoc false
  alias Anubis.Server.Response

  def ok(value, frame) do
    response = Response.tool() |> Response.json(value) |> Response.structured(value)
    {:reply, response, frame}
  end

  def error(reason, frame) do
    message =
      case reason do
        :not_found ->
          "not_found: no matching recipe revision"

        :recipe_trashed ->
          "recipe_trashed: restore this recipe from Trash before saving"

        :revision_conflict ->
          "revision_conflict: read the current recipe and confirm the next revision"

        :request_conflict ->
          "request_conflict: request ID already used for different input"

        :invalid_request ->
          "invalid_request: invalid recipe fields or arguments"

        :insufficient_scope ->
          "insufficient_scope: recipe operation not authorized"

        :database_unavailable ->
          "database_unavailable: writes require the persisted database"

        {:invalid_recipe, _} ->
          "invalid_recipe: recipe contract validation failed"

        %Ecto.Changeset{} ->
          "invalid_recipe: recipe validation failed"

        _ ->
          "recipe_operation_failed"
      end

    details = CoffeeLab.Recipes.Contract.errors(reason)
    response = Response.error(Response.tool(), message) |> Response.structured(%{error: details})
    {:reply, response, frame}
  end

  def from_context({:ok, value}, frame), do: ok(%{recipe: value}, frame)
  def from_context({:error, reason}, frame), do: error(reason, frame)
end

defmodule CoffeeLab.MCP.Tools.ListRecipes do
  @moduledoc "Search personal recipe summaries by title or slug; returns matching latest recipe DTOs."
  use Anubis.Server.Component,
    type: :tool,
    scopes: ["recipes:read"],
    annotations: %{"readOnlyHint" => true}

  schema do
    field :query, :string, max_length: 120, default: ""
    field :limit, :integer, min: 1, max: 50, default: 20
  end

  @impl true
  def execute(params, frame) do
    if CoffeeLab.MCP.Auth.allowed?(frame, "recipes:read") do
      recipes = CoffeeLab.Recipes.list_recipes(query: params.query, limit: params.limit)
      CoffeeLab.MCP.Result.ok(%{recipes: recipes}, frame)
    else
      CoffeeLab.MCP.Result.error(:insufficient_scope, frame)
    end
  end
end

defmodule CoffeeLab.MCP.Tools.GetRecipe do
  @moduledoc "Read one immutable recipe by slug; omit revision to fetch the latest."
  use Anubis.Server.Component,
    type: :tool,
    scopes: ["recipes:read"],
    annotations: %{"readOnlyHint" => true}

  schema do
    field :slug, :string, required: true, min_length: 1, max_length: 80
    field :revision, :integer, min: 1, max: 2_147_483_647
  end

  @impl true
  def execute(params, frame) do
    if CoffeeLab.MCP.Auth.allowed?(frame, "recipes:read") do
      CoffeeLab.Recipes.get_recipe(params.slug, Map.get(params, :revision) || :latest)
      |> CoffeeLab.MCP.Result.from_context(frame)
    else
      CoffeeLab.MCP.Result.error(:insufficient_scope, frame)
    end
  end
end

defmodule CoffeeLab.MCP.Tools.SaveRecipe do
  @moduledoc """
  Only after the owner approves: save a recipe as an immutable revision. Supply the exact complete
  snake_case recipe object as returned by get_recipe: recipe_slug, title, coffee_g, water_g, temp_c,
  equipment, bean, target_drawdown_s, pours, and optional revision. Preserve unknown values as null.
  expected_revision 0 creates a new slug; otherwise use the latest known revision number.
  Retry the same logical request with the same request_id.
  """

  use Anubis.Server.Component,
    type: :tool,
    scopes: ["recipes:write"],
    annotations: %{"readOnlyHint" => false, "destructiveHint" => false, "idempotentHint" => true}

  schema do
    field :request_id, :string, required: true, min_length: 1, max_length: 128
    field :expected_revision, :integer, required: true, min: 0, max: 2_147_483_646

    field :recipe, {:map, :any},
      required: true,
      description: "Complete snake_case recipe DTO; see get_recipe"
  end

  defoverridable input_schema: 0

  @impl true
  def input_schema do
    super()
    |> put_in(["properties", "recipe"], CoffeeLab.Recipes.Contract.json_schema())
    |> Map.put("additionalProperties", false)
  end

  @impl true
  def execute(params, frame) do
    cond do
      not CoffeeLab.MCP.Auth.allowed?(frame, "recipes:write") ->
        CoffeeLab.MCP.Result.error(:insufficient_scope, frame)

      not CoffeeLab.Recipes.persistence_available?() ->
        CoffeeLab.MCP.Result.error(:database_unavailable, frame)

      true ->
        CoffeeLab.Recipes.save_recipe(params.request_id, params.recipe, params.expected_revision)
        |> CoffeeLab.MCP.Result.from_context(frame)
    end
  end
end
