#!/bin/sh
# Runs only when PostgreSQL initializes an empty volume.
set -eu

# The installer generates a 64-character hexadecimal role credential. Keep
# the app login separate from the database superuser.
case "${COFFEE_LAB_APP_DB_SECRET:-}" in
  *[!0-9a-f]* | '') exit 1 ;;
esac
[ "${#COFFEE_LAB_APP_DB_SECRET}" -eq 64 ]

printf '%s\n%s\n' "$COFFEE_LAB_APP_DB_SECRET" "$COFFEE_LAB_APP_DB_SECRET" |
  createuser --username "$POSTGRES_USER" --pwprompt --login --no-superuser \
    --no-createdb --no-createrole --no-replication --no-bypassrls coffee_lab

createdb --username "$POSTGRES_USER" --owner coffee_lab coffee_lab
