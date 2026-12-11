# Go-live, step by step (owner runs steps 2, 4, 5 and 6; nothing here is automatic)

1. **Review and merge** the pull request `feat/workflow-automation-m7` → `main` (https://github.com/jakawis32763-sudo/ai-ceo-workspace/compare/main...feat/workflow-automation-m7). If Vercel auto-deploys `main`, merging deploys.
2. **Back up**: `DB_URL=... scripts/backup.sh` (or confirm a recent Supabase backup / PITR).
3. **Database**: Supabase → SQL Editor → paste `apply_m1_to_m7.sql` → Run once. It runs in one transaction: if anything fails, nothing is applied. Then open `/api/ready` on the site: `database` must be `true`.
4. **Vercel → Settings → Environment Variables (Production)**: `SUPABASE_SERVICE_ROLE_KEY`, `WEBHOOK_MASTER_SECRET` (`openssl rand -base64 48`), `CRON_SECRET` (`openssl rand -base64 24`). Redeploy so they take effect. Optional: `vercel.json` cron `{"crons":[{"path":"/api/workflows/tick","schedule":"0 3 * * *"}]}`.
5. **Smoke test**: log in → `/workflows` (publish a `log` flow, activate) → `/integrations` (create endpoint, reveal secret, send one signed event, then the same event again: second is `duplicate`) → `/dashboard`.
6. **If something is wrong**: Vercel → promote the previous deployment (instant). The database changes are additive and can stay; undo files are in `supabase/rollback/`.
