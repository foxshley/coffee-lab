defmodule CoffeeLab.WebAuth.BrowserProfile do
  @moduledoc "Coarse browser-reported metadata, never a device identity or authentication proof."

  @browsers [
    {"Edge", ["Edg/", "EdgA/", "EdgiOS/"]},
    {"Opera", ["OPR/", "Opera/"]},
    {"Firefox", ["Firefox/", "FxiOS/"]},
    {"Chrome", ["Chrome/", "CriOS/"]},
    {"Chromium", ["Chromium/"]},
    {"Safari", ["Safari/"]}
  ]
  @systems [
    {"Android", ["Android"]},
    {"iOS", ["iPhone", "iPad", "iPod"]},
    {"Windows", ["Windows NT"]},
    {"ChromeOS", ["CrOS"]},
    {"macOS", ["Macintosh", "Mac OS X"]},
    {"Linux", ["Linux"]}
  ]

  def from_headers([agent]) when is_binary(agent) and byte_size(agent) in 1..1024 do
    %{browser: match(agent, @browsers), operating_system: match(agent, @systems)}
  end

  def from_headers(_), do: %{browser: nil, operating_system: nil}

  defp match(agent, candidates) do
    Enum.find_value(candidates, fn {label, tokens} ->
      if :binary.match(agent, tokens) != :nomatch, do: label
    end)
  end
end
