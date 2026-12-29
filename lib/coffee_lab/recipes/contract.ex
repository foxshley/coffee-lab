defmodule CoffeeLab.Recipes.Contract do
  @moduledoc "Version 1 external recipe DTO and bounded, exact decimal input rules."
  import Ecto.Changeset

  @version 1
  @precision 6
  @max_integer 2_147_483_647
  def version, do: @version
  def max_integer, do: @max_integer

  # Compact decimal representations only. This bounds parser work and excludes
  # NaN, infinity, huge exponents, booleans and other coercions.
  defp decimal_input?(v) when is_integer(v) or is_float(v), do: true

  defp decimal_input?(v) when is_binary(v),
    do: byte_size(v) <= 24 and Regex.match?(~r/\A[+-]?\d+(?:\.\d+)?\z/, v)

  defp decimal_input?(_), do: false

  def precision(changeset, fields) do
    Enum.reduce(fields, changeset, fn field, cs ->
      validate_change(cs, field, fn ^field, value ->
        if Decimal.nan?(value) or Decimal.inf?(value) or
             not Decimal.equal?(Decimal.round(value, @precision), value),
           do: [{field, "must be a finite decimal with at most six fractional digits"}],
           else: []
      end)
    end)
  end

  def validate(dto), do: object(dto, "", spec())

  defp spec do
    %{
      "schema_version" => {:literal, @version},
      "recipe_slug" => {:text, 80},
      "revision" => {:integer, 1, @max_integer},
      "title" => {:text, 120},
      "bean" => {:nullable, {:text, 120}},
      "coffee_g" => {:decimal, 0.000001, 1000},
      "water_g" => {:decimal, 0.000001, 5000},
      "temp_c" => {:decimal, 0, 100},
      "equipment" =>
        {:object,
         %{
           "grinder" =>
             {:nullable,
              {:object,
               %{
                 "model" => {:text, 120},
                 "unit" => {:nullable, {:text, 40}},
                 "setting" => {:nullable, {:decimal, 0, 10000}}
               }}},
           "dripper" => {:object, %{"model" => {:text, 120}}},
           "filter" => {:nullable, {:object, %{"model" => {:text, 120}}}},
           "server" => {:nullable, {:object, %{"model" => {:text, 120}}}}
         }},
      "target_drawdown_s" =>
        {:nullable, {:object, %{"min" => {:integer, 0, 3600}, "max" => {:integer, 0, 3600}}}},
      "simulation_snapshot" =>
        {:nullable, {:object, CoffeeLab.Recipes.SimulationSnapshot.fields()}},
      "pours" =>
        {:list,
         {:object,
          %{
            "start_s" => {:decimal, 0, 3600},
            "grams" => {:decimal, 0.000001, 5000},
            "duration_s" => {:nullable, {:decimal, 0.000001, 3600}},
            "rate_g_s" => {:nullable, {:decimal, 0.000001, 500}},
            "agitation" => {:nullable, {:enum, ~w(none minimal swirl stir)}}
          }}}
    }
  end

  @doc "The MCP discovery schema is derived from the same structural field specification."
  def json_schema, do: schema({:object, spec()})

  defp schema({:object, fields}) do
    required =
      Enum.filter(
        Map.keys(fields),
        &(&1 in ~w(recipe_slug title coffee_g water_g temp_c equipment pours dripper model min max start_s grams version overrides))
      )

    %{
      "type" => "object",
      "additionalProperties" => false,
      "required" => Enum.sort(required),
      "properties" => Map.new(fields, fn {name, spec} -> {name, schema(spec)} end)
    }
  end

  defp schema({:nullable, type}), do: %{"anyOf" => [schema(type), %{"type" => "null"}]}

  defp schema({:list, type}),
    do: %{"type" => "array", "minItems" => 1, "maxItems" => 30, "items" => schema(type)}

  defp schema({:text, max}), do: %{"type" => "string", "maxLength" => max}

  defp schema({:integer, min, max}),
    do: %{"type" => "integer", "minimum" => min, "maximum" => max}

  defp schema({:literal, value}), do: %{"const" => value}
  defp schema({:number, min, max}), do: %{"type" => "number", "minimum" => min, "maximum" => max}
  defp schema({:enum, values}), do: %{"type" => "string", "enum" => values}

  defp schema({:decimal, min, max}) do
    %{
      "anyOf" => [
        %{"type" => "number", "minimum" => min, "maximum" => max, "multipleOf" => 0.000001},
        %{"type" => "string", "pattern" => "^[+-]?[0-9]+([.][0-9]+)?$", "maxLength" => 24}
      ],
      "description" =>
        "Finite decimal #{min}–#{max}, with at most six significant fractional digits. JSON number preferred; compact decimal string accepted for compatibility."
    }
  end

  def errors({:invalid_recipe, issue}), do: %{code: "invalid_recipe", issues: [issue]}

  def errors(%Ecto.Changeset{} = changeset) do
    %{
      code: "invalid_recipe",
      fields:
        traverse_errors(changeset, fn {message, opts} ->
          Enum.reduce(opts, message, fn {key, value}, text ->
            String.replace(
              text,
              "%{#{key}}",
              if(is_binary(value), do: value, else: inspect(value))
            )
          end)
        end)
    }
  end

  def errors(reason) when is_atom(reason), do: %{code: Atom.to_string(reason)}
  def errors(_), do: %{code: "recipe_operation_failed"}

  defp object(value, path, fields) when is_map(value) do
    Enum.reduce_while(value, :ok, fn {key, item}, :ok ->
      if is_binary(key) and Map.has_key?(fields, key) do
        field_path = if path == "", do: key, else: path <> "." <> key

        case check(item, field_path, fields[key]) do
          :ok -> {:cont, :ok}
          {:error, _} = error -> {:halt, error}
        end
      else
        # Never echo arbitrarily supplied unknown keys in errors.
        {:halt, invalid(path, "contains an unsupported field")}
      end
    end)
  end

  defp object(_, path, _), do: invalid(path, "must be an object")
  defp check(nil, _, {:nullable, _}), do: :ok
  defp check(value, path, {:nullable, type}), do: check(value, path, type)
  defp check(value, path, {:object, fields}), do: object(value, path, fields)

  defp check(value, path, {:list, type}) when is_list(value) and length(value) <= 30 do
    value
    |> Enum.with_index()
    |> Enum.reduce_while(:ok, fn {item, index}, :ok ->
      case check(item, path <> "[#{index}]", type) do
        :ok -> {:cont, :ok}
        {:error, _} = error -> {:halt, error}
      end
    end)
  end

  defp check(value, _, {:text, _}) when is_binary(value), do: :ok

  defp check(value, path, {:decimal, _, _}),
    do: if(decimal_input?(value), do: :ok, else: invalid(path, "must be a decimal number"))

  defp check(value, _, {:integer, min, max})
       when is_integer(value) and value >= min and value <= max, do: :ok

  defp check(value, _, {:literal, value}), do: :ok

  defp check(value, _, {:number, min, max})
       when is_number(value) and value >= min and value <= max, do: :ok

  defp check(value, path, {:enum, values}),
    do: if(value in values, do: :ok, else: invalid(path, "unsupported value"))

  defp check(_, path, _), do: invalid(path, "invalid field type or range")

  defp invalid(path, message),
    do:
      {:error,
       {:invalid_recipe, %{path: if(path == "", do: "recipe", else: path), message: message}}}
end
