defmodule CoffeeLabWeb.OwnerRetryRoute do
  @moduledoc "Local, read-only route recovery for interrupted owner sessions."

  alias CoffeeLab.Brews
  alias CoffeeLab.Recipes.Contract

  @max_path_bytes 512
  @max_query_bytes 2048
  @max_url_bytes 3072

  def from_request(%Plug.Conn{request_path: path, query_string: query}), do: build(path, query)

  # A LiveView navigation supplies an absolute URL. Only its local path and
  # supported query parameters can become a retry target.
  def from_navigation(url) when is_binary(url) and byte_size(url) <= @max_url_bytes do
    case URI.new(url) do
      {:ok, %URI{path: path, query: query}} -> build(path, query)
      _ -> "/brew"
    end
  end

  def from_navigation(_), do: "/brew"

  def from_session(route) when is_binary(route) and byte_size(route) <= @max_url_bytes do
    case URI.new(route) do
      {:ok, %URI{scheme: nil, authority: nil, host: nil, fragment: nil, path: path, query: query}} ->
        build(path, query)

      _ ->
        "/brew"
    end
  end

  def from_session(_), do: "/brew"

  defp build(path, query) when is_binary(path) and byte_size(path) <= @max_path_bytes do
    if Regex.match?(~r/\A\/(?:brew|recipes|timer|catalog|account)(?:\/[a-zA-Z0-9_-]+)*\z/, path) do
      case retry_query(route_kind(path), query) do
        "" -> path
        encoded -> path <> "?" <> encoded
      end
    else
      "/brew"
    end
  end

  defp build(_, _), do: "/brew"

  # Match query semantics to the actual routes, not just the first URL segment.
  defp route_kind("/brew"), do: :studio
  defp route_kind("/recipes"), do: :library

  defp route_kind(path) do
    case :binary.split(path, "/", [:global]) do
      ["", "brew", _slug, _revision] -> :brew_revision
      ["", "recipes", _slug] -> :recipe
      _ -> :none
    end
  end

  defp retry_query(kind, query)
       when is_binary(query) and byte_size(query) <= @max_query_bytes do
    query
    |> URI.query_decoder()
    # Treat array/map variants as ambiguous if the same scalar key is present.
    # Never pick one value out of a duplicate parameter.
    |> Enum.group_by(fn {key, _value} -> key |> :binary.split("[") |> hd() end)
    |> Enum.flat_map(fn
      {key, [{name, value}]} when key == name ->
        if allowed?(kind, key, value), do: [{key, value}], else: []

      _ ->
        []
    end)
    |> limit_log_pages()
    |> Enum.sort()
    |> URI.encode_query()
  rescue
    ArgumentError -> ""
  end

  defp retry_query(_, _), do: ""

  defp allowed?(:studio, "new", "1"), do: true
  defp allowed?(:brew_revision, "experiment", "1"), do: true
  defp allowed?(:library, "trash", "1"), do: true

  defp allowed?(:library, "q", value) do
    byte_size(value) <= 480 and String.valid?(value) and String.length(value) <= 120 and
      not Regex.match?(~r/[\x00-\x1f\x7f]/u, value)
  end

  defp allowed?(:recipe, key, value) when key in ["revision", "compare"],
    do: positive_integer?(value, Contract.max_integer())

  defp allowed?(:recipe, "logs_" <> revision, page) do
    positive_integer?(revision, Contract.max_integer()) and
      positive_integer?(page, Brews.max_brew_page())
  end

  defp allowed?(_, _, _), do: false

  defp positive_integer?(value, maximum) do
    byte_size(value) in 1..10 and Regex.match?(~r/\A[1-9][0-9]*\z/, value) and
      String.to_integer(value) <= maximum
  end

  # Recipe details display at most a selected revision and one comparison.
  # Discard an ambiguous set of extra pagination keys without affecting either
  # selected revision.
  defp limit_log_pages(pairs) do
    {logs, other} = Enum.split_with(pairs, fn {key, _} -> String.starts_with?(key, "logs_") end)
    if length(logs) <= 2, do: pairs, else: other
  end
end
