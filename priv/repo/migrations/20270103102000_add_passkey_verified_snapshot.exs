defmodule CoffeeLab.Repo.Migrations.AddPasskeyVerifiedSnapshot do
  use Ecto.Migration

  def change do
    alter table(:web_owner_sessions) do
      add :passkey_verified_snapshot, :map
    end

    # The previous schema recorded a count only after a successful lookup.
    # A nullable count is an attempted or failed check, never a verified zero.
    execute(
      """
      UPDATE web_owner_sessions
      SET passkey_verified_snapshot = jsonb_build_object(
        'count', passkey_count,
        'summaries', COALESCE(to_jsonb(passkey_summaries), '[]'::jsonb),
        'verified_at', to_char(passkey_checked_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
      WHERE passkey_count BETWEEN 0 AND 20 AND passkey_checked_at IS NOT NULL
      """,
      "SELECT 1"
    )
  end
end
