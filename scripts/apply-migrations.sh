#!/usr/bin/env bash
# Apply every wacrm migration, in order, to a Postgres connection.
#
# Usage:  DATABASE_URL='postgresql://postgres:PASS@HOST:5432/postgres' \
#           bash scripts/apply-migrations.sh
#
# Supabase: use the pooler URI on port 6543 when the direct host is IPv6-only.
# The script stops at the first error. Migrations are written defensively
# (IF NOT EXISTS / DROP ... IF EXISTS), so a re-run from 001 is safe.
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: set DATABASE_URL to the Postgres URI for the target project." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/supabase/migrations"

# Optional first argument: resume from this filename (e.g. 004_contact_delete_set_null.sql).
START="${1:-}"
started=0
[ -z "$START" ] && started=1

count=0
skipped=0
for f in $(ls *.sql | sort); do
  if [ "$started" -eq 0 ]; then
    if [ "$f" = "$START" ]; then started=1; else skipped=$((skipped + 1)); continue; fi
  fi

  printf '==> %-55s' "$f"

  # No --single-transaction: Supabase's transaction-mode pooler (port 6543,
  # the only route when the direct IPv6 host is unreachable) drops the
  # connection on a large DDL script wrapped in one transaction. ON_ERROR_STOP
  # still halts on the first real error, so a failure is visible and local.
  #
  # The pooler also drops connections at random under a run of 67 back-to-back
  # psql invocations, so each file gets three attempts. A dropped connection
  # before any statement ran is harmless; one mid-file leaves the earlier
  # statements applied, which these migrations tolerate because they are
  # written with IF NOT EXISTS / DROP ... IF EXISTS throughout.
  attempt=1
  until psql "$DATABASE_URL" --quiet --set ON_ERROR_STOP=1 --file "$f" > /dev/null 2>/tmp/wacrm-psql-err; do
    if [ "$attempt" -ge 3 ]; then
      echo "FAILED after $attempt attempts"
      echo
      sed 's/^/    /' /tmp/wacrm-psql-err >&2
      echo >&2
      echo "Resume with: bash scripts/apply-migrations.sh $f" >&2
      exit 1
    fi
    printf 'retry %s ' "$attempt"
    attempt=$((attempt + 1))
    sleep 3
  done

  echo "ok"
  count=$((count + 1))
  sleep 0.4   # keep under the pooler's connection rate limit
done

[ "$skipped" -gt 0 ] && echo "(skipped $skipped already-applied file(s))"

echo
echo "Applied $count migration(s)."
psql "$DATABASE_URL" --quiet --tuples-only --command \
  "select 'public tables: ' || count(*) from information_schema.tables where table_schema = 'public';"
