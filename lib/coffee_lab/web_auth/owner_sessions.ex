defmodule CoffeeLab.WebAuth.OwnerSessions do
  @moduledoc "Revocable, expiring browser sessions for the configured owner."

  import Ecto.Query
  alias CoffeeLab.Repo

  @lifetime 7 * 24 * 60 * 60
  @reset_cooldown 15 * 60

  defmodule Session do
    use Ecto.Schema

    @primary_key {:token_hash, :binary, autogenerate: false}
    schema "web_owner_sessions" do
      field :scope, :binary
      field :expires_at, :utc_datetime
      field :reset_authorized_until, :utc_datetime
    end
  end

  defmodule ResetLimit do
    use Ecto.Schema

    @primary_key {:owner_hash, :binary, autogenerate: false}
    schema "web_owner_reset_limits" do
      field :next_allowed_at, :utc_datetime
    end
  end

  def lifetime, do: @lifetime

  def issue(scope, previous_digest \\ nil, reset_authorized_until \\ nil) do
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
        expires_at: DateTime.add(now, @lifetime, :second),
        reset_authorized_until: reset_authorized_until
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

  def reset_authorized?(digest, scope) do
    Repo.exists?(eligible_reset(digest, scope, now()))
  rescue
    _ -> false
  end

  # Consume the fresh authentication exactly once and reserve a durable
  # cooldown atomically, before contacting the provider.
  def claim_password_reset(digest, scope, owner_hash) do
    current = now()
    next_allowed = DateTime.add(current, @reset_cooldown, :second)

    Repo.transaction(fn ->
      case Repo.update_all(eligible_reset(digest, scope, current),
             set: [reset_authorized_until: nil]
           ) do
        {1, _} -> :ok
        _ -> Repo.rollback(:reauthentication_required)
      end

      expired_limit =
        from r in ResetLimit,
          where: r.next_allowed_at <= ^current,
          update: [set: [next_allowed_at: ^next_allowed]]

      case Repo.insert_all(ResetLimit, [%{owner_hash: owner_hash, next_allowed_at: next_allowed}],
             conflict_target: [:owner_hash],
             on_conflict: expired_limit
           ) do
        {1, _} -> :ok
        _ -> Repo.rollback(:rate_limited)
      end
    end)
    |> case do
      {:ok, :ok} -> :ok
      {:error, reason} -> {:error, reason}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  def revoke_all(digest, scope) do
    current = now()

    Repo.transaction(fn ->
      current_session =
        Repo.one(
          from s in Session,
            where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current,
            lock: "FOR UPDATE"
        )

      if is_nil(current_session), do: Repo.rollback(:invalid_session)
      Repo.delete_all(from s in Session, where: s.scope == ^scope)
      :ok
    end)
    |> case do
      {:ok, :ok} -> :ok
      {:error, reason} -> {:error, reason}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  # Called only after a claimed reset request is accepted by the provider.
  def revoke_after_password_reset(scope) do
    Repo.delete_all(from s in Session, where: s.scope == ^scope)
    :ok
  rescue
    _ -> {:error, :revocation_failed}
  end

  defp eligible_reset(digest, scope, current) do
    from s in Session,
      where:
        s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current and
          s.reset_authorized_until > ^current
  end

  defp hash(token), do: :crypto.hash(:sha256, token)
  defp now, do: DateTime.utc_now() |> DateTime.truncate(:second)
end
