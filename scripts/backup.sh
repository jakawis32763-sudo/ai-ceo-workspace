#!/usr/bin/env bash
# Logical backup of the public schema (data + structure). Needs pg_dump and DB_URL (Supabase → Settings → Database → connection string).
# Usage: DB_URL=postgresql://... scripts/backup.sh [outdir]
set -euo pipefail
: "${DB_URL:?set DB_URL to the database connection string}"
OUT="${1:-.}/ceo-$(date +%F-%H%M).dump"
pg_dump "$DB_URL" --schema=public --format=custom --no-owner --file="$OUT"
pg_restore --list "$OUT" >/dev/null   # proves the file is readable
echo "backup written and verified: $OUT ($(wc -c <"$OUT") bytes)"
