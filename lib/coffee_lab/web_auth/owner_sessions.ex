defmodule CoffeeLab.WebAuth.OwnerSessions do
  @moduledoc "Revocable, expiring browser sessions for the configured owner."

  import Ecto.Query
  alias CoffeeLab.Repo
  alias CoffeeLab.WebAuth.PasskeySnapshot

  @lifetime 7 * 24 * 60 * 60
  @reset_cooldown 15 * 60
  @passkey_cooldown 15 * 60
  @activity_interval 5 * 60
  @browser_list_limit 20

  defmodule Session do
    use Ecto.Schema

    @primary_key {:token_hash, :binary, autogenerate: false}
    schema "web_owner_sessions" do
      field :scope, :binary
      field :browser_id, :binary
      field :browser, :string
      field :operating_system, :string
      field :started_at, :utc_datetime
      field :last_active_at, :utc_datetime
      field :expires_at, :utc_datetime
      field :reset_authorized_until, :utc_datetime
      field :recovery_email_verified, :boolean
      field :passkey_count, :integer
      field :passkey_summaries, {:array, :map}
      field :passkey_checked_at, :utc_datetime
      field :passkey_verified_snapshot, :map
      field :passkey_check_hash, :binary
      field :passkey_check_claimed, :boolean, default: false
      field :verification_hash, :binary
      field :verification_claimed, :boolean, default: false
    end
  end

  defmodule ResetLimit do
    use Ecto.Schema

    @primary_key {:owner_hash, :binary, autogenerate: false}
    schema "web_owner_reset_limits" do
      field :next_allowed_at, :utc_datetime
    end
  end

  defmodule Generation do
    use Ecto.Schema

    @primary_key {:scope, :binary, autogenerate: false}
    schema "web_owner_session_generations" do
      field :value, :integer
    end
  end

  def lifetime, do: @lifetime

  # Capture the generation before redirecting to the identity provider.
  # A later callback cannot establish a session across a scope revocation.
  def generation(scope) do
    Repo.transaction(fn -> lock_generation(scope).value end)
  rescue
    _ -> {:error, :session_unavailable}
  end

  def issue(
        scope,
        generation,
        previous_digest \\ nil,
        reset_authorized_until \\ nil,
        recovery_email_verified \\ nil,
        profile \\ %{browser: nil, operating_system: nil}
      ) do
    token = :crypto.strong_rand_bytes(32) |> Base.url_encode64(padding: false)
    now = now()

    Repo.transaction(fn ->
      if lock_generation(scope).value != generation, do: Repo.rollback(:stale_login)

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
        browser_id: :crypto.strong_rand_bytes(32),
        browser: profile.browser,
        operating_system: profile.operating_system,
        started_at: now,
        last_active_at: now,
        expires_at: DateTime.add(now, @lifetime, :second),
        reset_authorized_until: reset_authorized_until,
        recovery_email_verified: recovery_email_verified
      })
    end)
    |> case do
      {:ok, _session} -> {:ok, token}
      {:error, :stale_login} -> {:error, :stale_login}
      {:error, _reason} -> {:error, :session_unavailable}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  def authenticate(token, scope) when is_binary(token) and byte_size(token) == 43 do
    digest = hash(token)

    with :ok <- check(digest, scope), do: {:ok, digest}
  end

  def authenticate(_, _), do: :error

  @doc "Distinguish a rejected session from a session whose validity cannot be checked."
  def check(digest, scope) when is_binary(digest) and byte_size(digest) == 32 do
    current_time = now()

    if Repo.exists?(
         from s in Session,
           where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current_time
       ),
       do: :ok,
       else: :error
  rescue
    _ -> {:error, :session_unavailable}
  end

  def check(_, _), do: :error

  def valid?(digest, scope), do: check(digest, scope) == :ok

  @doc "Record activity only when an authenticated browser's last observation is stale."
  def check_activity(digest, scope) when is_binary(digest) and byte_size(digest) == 32 do
    current = now()
    cutoff = DateTime.add(current, -@activity_interval, :second)
    query = active_session(digest, scope, current)

    case Repo.one(from s in query, select: {s.last_active_at}) do
      nil ->
        :error

      {last_active} ->
        if is_nil(last_active) or DateTime.compare(last_active, cutoff) != :gt do
          # Concurrent requests share the same cutoff. Never extend expiry or
          # update a revoked/expired session, and do not write on every request.
          case Repo.update_all(
                 from(s in query,
                   where: is_nil(s.last_active_at) or s.last_active_at <= ^cutoff
                 ),
                 set: [last_active_at: current]
               ) do
            {1, _} -> :ok
            _ -> check(digest, scope)
          end
        else
          :ok
        end
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  def check_activity(_, _), do: :error

  @doc "Return the stable identity of a currently valid session, for server-side revocation."
  def browser_identity(digest, scope) do
    case Repo.one(from s in active_session(digest, scope, now()), select: s.browser_id) do
      id when is_binary(id) -> {:ok, id}
      _ -> :error
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  @doc "List a bounded set of active browsers, always including the initiating browser first."
  def list_browsers(digest, scope) do
    Repo.transaction(fn ->
      lock_generation(scope)
      current = now()

      case Repo.one(from s in active_session(digest, scope, current), select: s.browser_id) do
        nil ->
          Repo.rollback(:invalid_session)

        current_id ->
          browsers =
            Repo.all(
              from s in Session,
                where: s.scope == ^scope and s.expires_at > ^current,
                order_by: [
                  desc: s.browser_id == ^current_id,
                  desc_nulls_last: s.last_active_at,
                  desc_nulls_last: s.started_at,
                  desc: s.expires_at,
                  asc: s.browser_id
                ],
                limit: ^(@browser_list_limit + 1),
                select: %{
                  id: s.browser_id,
                  current: s.browser_id == ^current_id,
                  browser: s.browser,
                  operating_system: s.operating_system,
                  started_at: s.started_at,
                  last_active_at: s.last_active_at,
                  expires_at: s.expires_at
                }
            )

          {Enum.take(browsers, @browser_list_limit), length(browsers) > @browser_list_limit}
      end
    end)
  rescue
    _ -> {:error, :session_unavailable}
  end

  @doc "Revoke another browser without changing the initiating session or any other scope."
  def revoke_other_browser(digest, scope, target_id) when is_binary(target_id) do
    Repo.transaction(fn ->
      lock_generation(scope)
      current = now()

      case Repo.one(from s in active_session(digest, scope, current), select: s.browser_id) do
        nil -> Repo.rollback(:invalid_session)
        ^target_id -> Repo.rollback(:self_target)
        _ -> :ok
      end

      # A concurrently rotated verification keeps the same browser identity.
      # The generation lock serializes deletion against that replacement.
      case Repo.delete_all(
             from s in Session,
               where: s.scope == ^scope and s.browser_id == ^target_id and s.expires_at > ^current
           ) do
        {1, _} -> :ok
        _ -> Repo.rollback(:target_not_active)
      end
    end)
  rescue
    _ -> {:error, :session_unavailable}
  end

  def revoke_other_browser(_, _, _), do: {:error, :invalid_session}

  defp active_session(digest, scope, current) do
    from s in Session,
      where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current
  end

  @doc "Check that an account lookup still belongs to the initiating session."
  def check_generation(digest, scope, generation) do
    case Repo.transaction(fn ->
           if lock_generation(scope).value == generation, do: check(digest, scope), else: :error
         end) do
      {:ok, result} -> result
      {:error, _reason} -> {:error, :session_unavailable}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  @doc "Return the latest passkey status and whether a silent refresh is due."
  def passkey_snapshot(digest, scope) do
    case Repo.one(
           from s in active_session(digest, scope, now()),
             select:
               {s.passkey_count, s.passkey_summaries, s.passkey_checked_at,
                s.passkey_verified_snapshot}
         ) do
      {count, summaries, attempted_at, verified_snapshot} ->
        {PasskeySnapshot.status(count, summaries, attempted_at, verified_snapshot),
         is_nil(attempted_at) or refresh_due?(attempted_at)}

      _ ->
        {:unknown, false}
    end
  rescue
    _ -> {:unknown, false}
  end

  def passkey_status(digest, scope), do: elem(passkey_snapshot(digest, scope), 0)

  @doc "Read the pinned recovery address's verification status from the signed-in session."
  def recovery_email_verified(digest, scope) do
    Repo.one(
      from s in Session,
        where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^now(),
        select: s.recovery_email_verified
    )
  rescue
    _ -> nil
  end

  defp refresh_due?(checked_at),
    do: DateTime.diff(now(), checked_at, :second) >= @passkey_cooldown

  @doc "Reserve a silent lookup within the cooldown, even if the provider never returns."
  def begin_passkey_check(digest, scope, generation, state) do
    current = now()
    cutoff = DateTime.add(current, -@passkey_cooldown, :second)

    update_current_session(
      digest,
      scope,
      generation,
      fn query ->
        due =
          from s in query, where: is_nil(s.passkey_checked_at) or s.passkey_checked_at <= ^cutoff

        case Repo.one(
               from s in due,
                 select:
                   {s.passkey_count, s.passkey_summaries, s.passkey_checked_at,
                    s.passkey_verified_snapshot}
             ) do
          nil ->
            {0, nil}

          {count, summaries, checked_at, previous} ->
            # Capture any latest successful legacy result before clearing the
            # current status. The generation lock also serializes old writers.
            verified = PasskeySnapshot.capture(count, summaries, checked_at) || previous

            Repo.update_all(due,
              set: [
                passkey_count: nil,
                passkey_summaries: nil,
                passkey_checked_at: current,
                passkey_verified_snapshot: verified,
                passkey_check_hash: hash(state),
                passkey_check_claimed: false
              ]
            )
        end
      end,
      :passkey_not_due
    )
  end

  @doc "Consume a matching status authorization once before contacting the provider."
  def claim_passkey_check(digest, scope, generation, state) do
    state_hash = hash(state)

    update_current_session(digest, scope, generation, fn query ->
      Repo.update_all(
        from(s in query,
          where: s.passkey_check_hash == ^state_hash and not s.passkey_check_claimed
        ),
        set: [passkey_check_claimed: true]
      )
    end)
  end

  # A newer check can supersede a claimed request while the provider is
  # responding. Recheck the exact claim before storing its result. A status
  # refresh never creates a browser session or authorizes password recovery.
  def save_passkey_status(digest, scope, generation, state, result) do
    current = now()
    state_hash = hash(state)

    # Maintain the legacy attempt fields and write a coherent historical
    # snapshot only when the provider supplied a validated result.
    changes =
      case result do
        {:ok, count, summaries} when count in 0..20 and length(summaries) == count ->
          case PasskeySnapshot.capture(count, summaries, current) do
            nil ->
              [passkey_count: nil, passkey_summaries: nil]

            snapshot ->
              [
                passkey_count: count,
                passkey_summaries: summaries,
                passkey_verified_snapshot: snapshot
              ]
          end

        :unavailable ->
          [passkey_count: nil, passkey_summaries: nil]
      end

    update_current_session(digest, scope, generation, fn query ->
      Repo.update_all(
        from(s in query,
          where: s.passkey_check_hash == ^state_hash and s.passkey_check_claimed
        ),
        set:
          changes ++
            [passkey_checked_at: current, passkey_check_hash: nil, passkey_check_claimed: false]
      )
    end)
  end

  @doc "Reserve a password verification for the initiating browser session."
  def begin_verification(digest, scope, generation, state) do
    update_current_session(digest, scope, generation, fn query ->
      Repo.update_all(query, set: [verification_hash: hash(state), verification_claimed: false])
    end)
  end

  @doc "Claim a matching verification once before exchanging the provider code."
  def claim_verification(digest, scope, generation, state) do
    state_hash = hash(state)

    update_current_session(digest, scope, generation, fn query ->
      Repo.update_all(
        from(s in query,
          where: s.verification_hash == ^state_hash and not s.verification_claimed
        ),
        set: [verification_claimed: true]
      )
    end)
  end

  @doc "Rotate the initiating session only if its claimed verification is still valid."
  def complete_verification(
        digest,
        scope,
        generation,
        state,
        %DateTime{} = expiry,
        email_verified
      ) do
    token = :crypto.strong_rand_bytes(32) |> Base.url_encode64(padding: false)
    state_hash = hash(state)

    Repo.transaction(fn ->
      if lock_generation(scope).value != generation, do: Repo.rollback(:stale_login)
      current = now()
      if DateTime.compare(expiry, current) != :gt, do: Repo.rollback(:expired_verification)

      # Deleting exactly the initiating session under the generation lock
      # prevents a callback from resurrecting a logged-out or rotated session.
      query =
        from s in Session,
          where:
            s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current and
              s.verification_hash == ^state_hash and s.verification_claimed,
          select:
            {s.browser_id, s.browser, s.operating_system, s.started_at, s.last_active_at,
             s.passkey_count, s.passkey_summaries, s.passkey_checked_at,
             s.passkey_verified_snapshot}

      case Repo.delete_all(query) do
        {1,
         [
           {browser_id, browser, operating_system, started_at, last_active_at, passkey_count,
            passkey_summaries, passkey_checked_at, passkey_verified_snapshot}
         ]} ->
          Repo.insert!(%Session{
            token_hash: hash(token),
            scope: scope,
            browser_id: browser_id,
            browser: browser,
            operating_system: operating_system,
            started_at: started_at,
            last_active_at: last_active_at,
            expires_at: DateTime.add(current, @lifetime, :second),
            reset_authorized_until: expiry,
            recovery_email_verified: email_verified,
            passkey_count: passkey_count,
            passkey_summaries: passkey_summaries,
            passkey_checked_at: passkey_checked_at,
            passkey_verified_snapshot: passkey_verified_snapshot
          })

        _ ->
          Repo.rollback(:invalid_session)
      end
    end)
    |> case do
      {:ok, _session} -> {:ok, token}
      {:error, reason} -> {:error, reason}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  # Account flow mutations use the same generation lock as scope revocation.
  defp update_current_session(digest, scope, generation, update, no_match \\ :invalid_session) do
    Repo.transaction(fn ->
      if lock_generation(scope).value != generation, do: Repo.rollback(:stale_login)

      current = now()

      query =
        from s in Session,
          where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current

      case update.(query) do
        {1, _} -> :ok
        _ -> Repo.rollback(no_match)
      end
    end)
    |> case do
      {:ok, :ok} -> :ok
      {:error, reason} -> {:error, reason}
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  @doc "Authenticate a logout request and capture the browser identity before rotation."
  def logout_identity(token, scope) when is_binary(token) and byte_size(token) == 43 do
    digest = hash(token)
    current = now()

    case Repo.one(
           from s in Session,
             where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current,
             select: s.browser_id
         ) do
      id when is_binary(id) -> {:ok, id}
      _ -> :error
    end
  rescue
    _ -> {:error, :session_unavailable}
  end

  def logout_identity(_, _), do: :error

  @doc "Revoke a browser and any replacement token issued during verification."
  def revoke_browser(browser_id, scope) do
    # A logout request authenticates the original token, then deletes by the
    # stable browser identity under the same lock as session rotation.
    Repo.transaction(fn ->
      lock_generation(scope)

      Repo.delete_all(from s in Session, where: s.scope == ^scope and s.browser_id == ^browser_id)

      :ok
    end)
    |> case do
      {:ok, :ok} -> :ok
      _ -> {:error, :session_unavailable}
    end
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
      generation = lock_generation(scope)

      current_session =
        Repo.one(
          from s in Session,
            where: s.token_hash == ^digest and s.scope == ^scope and s.expires_at > ^current,
            lock: "FOR UPDATE"
        )

      if is_nil(current_session), do: Repo.rollback(:invalid_session)
      revoke_scope(generation)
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
    Repo.transaction(fn ->
      scope |> lock_generation() |> revoke_scope()
      :ok
    end)
    |> case do
      {:ok, :ok} -> :ok
      {:error, _reason} -> {:error, :revocation_failed}
    end
  rescue
    _ -> {:error, :revocation_failed}
  end

  # Every session issue and scope-wide revocation takes the same row lock.
  # The generation persists even when there are no browser sessions.
  defp lock_generation(scope) do
    Repo.insert_all(Generation, [%{scope: scope, value: 0}],
      conflict_target: [:scope],
      on_conflict: :nothing
    )

    Repo.one!(from g in Generation, where: g.scope == ^scope, lock: "FOR UPDATE")
  end

  defp revoke_scope(%Generation{scope: scope, value: value}) do
    Repo.update_all(from(g in Generation, where: g.scope == ^scope), set: [value: value + 1])
    Repo.delete_all(from s in Session, where: s.scope == ^scope)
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
