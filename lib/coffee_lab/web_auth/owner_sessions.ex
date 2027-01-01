defmodule CoffeeLab.WebAuth.OwnerSessions do
  @moduledoc "Revocable, expiring browser sessions for the configured owner."

  import Ecto.Query
  alias CoffeeLab.Repo

  @lifetime 7 * 24 * 60 * 60

  defmodule Session do
    use Ecto.Schema

    @primary_key {:token_hash, :binary, autogenerate: false}
    schema "web_owner_sessions" do
      field :scope, :binary
      field :expires_at, :utc_datetime
    end
  end

  def lifetime, do: @lifetime

  def issue(scope, previous_digest \\ nil) do
    token = :crypto.strong_rand_bytes(32) |> Base.url_encode64(padding: false)
    now = now()

    Repo.transaction(fn ->
      Repo.delete_all(from s in Session, where: s.expires_at <= ^now)

      if is_binary(previous_digest) do
        Repo.delete_all(
          from s in Session,
            where: s.token_hash == ^previous_digest and s.scope == ^scope
        )
      end

      Repo.insert!(%Session{
        token_hash: hash(token),
        scope: scope,
        expires_at: DateTime.add(now, @lifetime, :second)
      })
    end)
    |> case do
      {:ok, _session} -> {:ok, token}
      {:error, _reason} -> {:error, :session_unavailable}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  def authenticate(token, scope) when is_binary(token) and byte_size(token) == 43 do
    digest = hash(token)
    if valid?(digest, scope), do: {:ok, digest}, else: :error
  end

  def authenticate(_, _), do: :error

  def valid?(digest, scope) when is_binary(digest) and byte_size(digest) == 32 do
    current_time = now()

    Repo.exists?(
      from s in Session,
        where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current_time
    )
  rescue
    _ -> false
  end

  def valid?(_, _), do: false

  def revoke(digest, scope) do
    Repo.delete_all(from s in Session, where: s.token_hash == ^digest and s.scope == ^scope)
    :ok
  rescue
    _ -> {:error, :session_unavailable}
  end

  defp hash(token), do: :crypto.hash(:sha256, token)
  defp now, do: DateTime.utc_now() |> DateTime.truncate(:second)
end
