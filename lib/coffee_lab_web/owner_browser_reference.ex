defmodule CoffeeLabWeb.OwnerBrowserReference do
  @moduledoc "Short-lived opaque revocation targets restricted to their issuing owner session."
  alias CoffeeLabWeb.Endpoint

  @salt "coffee-lab:web-browser-revoke:v1"
  @max_age 15 * 60

  # Legacy browser identifiers were backfilled from token hashes. Encrypt
  # rather than signing the payload so neither identifier appears in HTML.
  def issue(scope, digest, target_id),
    do: Phoenix.Token.encrypt(Endpoint, @salt, {scope, digest, target_id})

  def resolve(reference, scope, digest)
      when is_binary(reference) and byte_size(reference) in 1..1024 do
    case Phoenix.Token.decrypt(Endpoint, @salt, reference, max_age: @max_age) do
      {:ok, {^scope, ^digest, id}} when is_binary(id) and byte_size(id) in [16, 32] -> {:ok, id}
      {:error, :expired} -> expired_reference(reference, scope, digest)
      _ -> :error
    end
  end

  def resolve(_, _, _), do: :error

  # Recheck cryptographic ownership of an expired reference solely to choose
  # the error response. An expired target is never returned or authorized.
  defp expired_reference(reference, scope, digest) do
    case Phoenix.Token.decrypt(Endpoint, @salt, reference, max_age: :infinity) do
      {:ok, {^scope, ^digest, id}} when is_binary(id) and byte_size(id) in [16, 32] ->
        {:error, :expired}

      _ ->
        :error
    end
  end
end
