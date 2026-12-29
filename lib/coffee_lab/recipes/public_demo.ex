defmodule CoffeeLab.Recipes.PublicDemo do
  @moduledoc "Synthetic, public recipe. Never copies an owner's saved recipes or calibration."

  def recipe do
    %{
      "schema_version" => CoffeeLab.Recipes.Contract.version(),
      "recipe_slug" => "public-pour-over",
      "title" => "Public Pour-over",
      "revision" => 1,
      "coffee_g" => 12,
      "water_g" => 200,
      "temp_c" => 92,
      "equipment" => %{
        "grinder" => nil,
        "dripper" => %{"model" => "Hario V60"},
        "filter" => %{"model" => "Hario V60 paper"},
        "server" => %{"model" => "Glass carafe"}
      },
      "bean" => nil,
      "target_drawdown_s" => nil,
      "pours" => [
        %{
          "start_s" => 0,
          "grams" => 35,
          "duration_s" => 12,
          "rate_g_s" => nil,
          "agitation" => "none"
        },
        %{
          "start_s" => 40,
          "grams" => 80,
          "duration_s" => 27,
          "rate_g_s" => nil,
          "agitation" => "none"
        },
        %{
          "start_s" => 80,
          "grams" => 85,
          "duration_s" => 29,
          "rate_g_s" => nil,
          "agitation" => "none"
        }
      ]
    }
  end
end
