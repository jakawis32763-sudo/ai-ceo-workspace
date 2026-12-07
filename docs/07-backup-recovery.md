# 07 · Backup and recovery

## What to protect

| Data | Where |
|---|---|
| All business records | Supabase PostgreSQL (`public` schema) |
| Accounts | Supabase Auth (`auth` schema) |
| Files (from Phase 4) | Supabase Storage buckets |
| Configuration | `.env.local` / host env vars (store in a password manager, not in git) |

## Routine

1. **Platform backups** — Supabase Pro includes daily backups; enable Point-in-Time Recovery if company accounting data lives here.
2. **Own monthly dump** (works on any plan) — Project Settings → Database → connection string, then:
   ```bash
   pg_dump "$DB_URL" --schema=public --format=custom --file=ceo-$(date +%F).dump
   ```
   Keep at least 12 monthly copies, one off-site (e.g. encrypted Google Drive folder). Accounting records should be retained per Thai law (generally at least 5 years).
3. **Accountant exports** (Phase 4) are a human-readable secondary copy per workspace.

## Restore

```bash
# into a fresh Supabase project after running the migrations:
pg_restore --data-only --disable-triggers --dbname="$NEW_DB_URL" ceo-2026-12-01.dump
```
Then re-create the owner user with the **same UUID** if `auth` was not restored (or restore `auth.users` from a full dump).

## Test it

Once a quarter, restore the latest dump into a scratch project and open the dashboard. A backup that was never restored is not a backup.
