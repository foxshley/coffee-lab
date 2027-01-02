defmodule CoffeeLab.WebAuth.PasskeySnapshot do
  @moduledoc "A verified passkey summary with its own observation time."

  @type summary :: %{String.t() => String.t()}
  @type status ::
          {:checked, non_neg_integer(), [summary()], DateTime.t()}
          | {:stale, non_neg_integer(), [summary()], DateTime.t(), DateTime.t()}
          | {:unavailable, DateTime.t()}
          | :never_checked
          | :unknown

  # The legacy fields represent the latest attempt and only contain a count
  # when that attempt succeeded. Older releases may still write those fields
  # during a rolling deploy, so a matching legacy result is a coherent fallback.
  def capture(count, summaries, %DateTime{} = checked_at) when count in 0..20 do
    summaries = summaries || []

    if valid_summaries?(summaries, count) do
      %{
        "count" => count,
        "summaries" => summaries,
        "verified_at" => DateTime.to_iso8601(checked_at)
      }
    end
  end

  def capture(_, _, _), do: nil

  @doc "Read the coherent latest attempt, otherwise the last verified snapshot as explicitly stale."
  @spec status(integer() | nil, [summary()] | nil, DateTime.t() | nil, map() | nil) :: status()
  def status(nil, nil, nil, nil), do: :never_checked

  def status(count, summaries, attempted_at, verified_snapshot) do
    case parse(capture(count, summaries, attempted_at)) do
      {:ok, count, summaries, verified_at} ->
        {:checked, count, summaries, verified_at}

      :error ->
        previous_status(verified_snapshot, attempted_at)
    end
  end

  defp previous_status(snapshot, %DateTime{} = attempted_at) do
    case parse(snapshot) do
      {:ok, count, summaries, verified_at} ->
        {:stale, count, summaries, verified_at, attempted_at}

      :error ->
        {:unavailable, attempted_at}
    end
  end

  defp previous_status(_, _), do: :unknown

  defp parse(%{"count" => count, "summaries" => summaries, "verified_at" => timestamp})
       when count in 0..20 and is_binary(timestamp) and byte_size(timestamp) <= 64 do
    with true <- valid_summaries?(summaries, count),
         {:ok, verified_at, 0} <- DateTime.from_iso8601(timestamp) do
      {:ok, count, summaries, verified_at}
    else
      _ -> :error
    end
  end

  defp parse(_), do: :error

  # Historic count-only deployments may not have details for all passkeys.
  # Reject unexpected fields rather than passing untrusted metadata to the UI.
  defp valid_summaries?(summaries, count) when is_list(summaries) and length(summaries) <= count,
    do: Enum.all?(summaries, &valid_summary?/1)

  defp valid_summaries?(_, _), do: false

  defp valid_summary?(summary) when is_map(summary) do
    Enum.all?(summary, fn
      {"created_on", value} when is_binary(value) and byte_size(value) == 10 ->
        match?({:ok, _}, Date.from_iso8601(value))

      {"device_type", value} ->
        value in ["single_device", "multi_device"]

      _ ->
        false
    end)
  end

  defp valid_summary?(_), do: false
end
