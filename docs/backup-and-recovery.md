# Local backup and recovery

PostgreSQL contains the recipe versions, idempotency receipts, bean/equipment presets
and measured brew history. Unsaved browser drafts are not database records. Explicitly saved simulation
settings belong to their recipe revisions. This manual procedure does not create off-device backups automatically.

## Create a backup

With **this project's** Compose database running, choose a fresh private path
outside the repository (the parent directory must already exist):

```sh
mkdir -p -m 700 ~/CoffeeLabBackups
python3 scripts/backup_db.py ~/CoffeeLabBackups/coffee-lab-YYYY-MM-DD.dump
```

The command creates a PostgreSQL custom-format archive from `coffee_lab_dev` using
the dedicated Compose service `db`, writes it to a mode-0600 temporary file,
reads the whole archive with `pg_restore --file=/dev/null`, then publishes it
without overwriting an existing file. A readable archive is not proof of a
successful restore. Test recovery separately.

Treat the archive as private personal data. Copy it to independently protected
storage if you want loss-of-device recovery. No offsite retention or periodic job
has been configured.

## Restore to a separate fresh database

Never restore over a working database, use `--clean`, or drop data as part of
this procedure. Stop any app pointing at a recovery database before restoring.
Use a new unique database name such as `coffee_lab_recovery_20270101`.

```sh
# Read archive metadata first.
docker compose exec -T db pg_restore --list < ~/CoffeeLabBackups/coffee-lab-YYYY-MM-DD.dump

# Must succeed. createdb refuses an existing name. Stop if it fails.
docker compose exec -T db createdb -U coffee_lab coffee_lab_recovery_20270101 &&
  docker compose exec -T db pg_restore -U coffee_lab \
    --dbname=coffee_lab_recovery_20270101 --exit-on-error --single-transaction \
    --no-owner --no-acl < ~/CoffeeLabBackups/coffee-lab-YYYY-MM-DD.dump
```

Compare row counts, recipe revisions, brew logs, catalog presets and request
receipts with the source. Keep the recovery database separate until the restore
and a fresh backup of the active database have been verified. If recovery fails,
fix the problem and use another fresh database. The active database is unchanged.

## Verify

Run `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts -p test_backup_db.py`
to check archive validation and overwrite protection. For a permanent server,
use the [deployment and recovery runbook](deployment-runbook.md) for scheduled
backups, off-device copies and restore tests.
