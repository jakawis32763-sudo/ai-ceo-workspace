#!/usr/bin/env bash
# Applies every migration to a fresh PostgreSQL database (with a minimal
# Supabase auth stub) and runs the SQL behaviour tests.
# Uses the standard libpq variables (PGHOST, PGPORT, PGUSER, PGPASSWORD) for
# a server where you may create databases.
# Usage: PGHOST=localhost PGUSER=postgres scripts/test-db.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="ceo_test_$$"
psql -d postgres -qc "create database $DB" >/dev/null
trap 'psql -d postgres -qc "drop database if exists $DB" >/dev/null' EXIT
run() { psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$1" >/dev/null; }
run "$ROOT/supabase/tests/00_supabase_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do echo "migrate: $(basename "$f")"; run "$f"; done
run "$ROOT/supabase/tests/01_grants.sql"
for f in "$ROOT"/supabase/tests/*.test.sql; do
  echo "test:    $(basename "$f")"
  if ! out=$(psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$f" 2>&1); then
    echo "$out" | grep -vE '^\s*$' | tail -5; echo "FAILED: $(basename "$f")"; exit 1
  fi
  echo "$out" | grep -E 'PASSED' || { echo "FAILED: no pass marker"; exit 1; }
done
