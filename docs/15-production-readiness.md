# 15 · Integrations, security hardening and production readiness (Milestone 6)

**Nothing in this milestone has been deployed, pushed or applied to a live database.** Every step below that touches production needs the owner's explicit go-ahead.

## 1. Architecture as inspected
Next.js 15 on Vercel (Hobby), Supabase (Auth + Postgres + RLS). Browser pages use the user's cookie session; RLS is the security boundary. Before M6 there was no service-role client, no API route, no security header, no cron and no rate limit. Vercel Hobby cron runs at most once a day; Preview deployments have no Supabase variables.

## 2. What was added
| Area | Where | Behaviour |
|---|---|---|
| Signed webhook intake | `POST /api/webhooks/{endpointId}` (`src/lib/integrations/webhook.ts`) | HMAC-SHA256 over `timestamp.body`, 5-minute window, constant-time compare, mandatory `X-Event-Id` (a repeat never runs twice), JSON object ≤ 64 KB. Unknown, revoked, stale, rotated and wrongly signed all return the same `401`. |
| Endpoint secrets | `integration_endpoints` | Never stored. Derived as `HMAC(WEBHOOK_MASTER_SECRET, endpoint:version)`. Reveal is admin-only and audited; rotate bumps the version (old secret dies at once); revoke is permanent. |
| Delivery log | `webhook_deliveries` | Outcome, event id, size. No payloads, headers or secrets. Purged after 30 days. |
| Rate limits | `system_rate_limit_hit` | DB-backed fixed window shared by all serverless instances: 60/min per client (salted hash of address), 120/min per endpoint, 30/min on tick. If the limiter fails, intake **fails closed** (503). |
| Scheduled worker | `GET/POST /api/workflows/tick` | Bearer `CRON_SECRET`. Runs due executions (retry back-off over, or a dead worker's lease expired) → automatic retries now actually happen. Also purges old operational rows. |
| Health | `/api/health` (liveness), `/api/ready` (booleans only) | No values, hostnames or errors are exposed. |
| Headers | `next.config.ts` → `src/lib/security/headers.ts` | nosniff, frame DENY, referrer, permissions, COOP, HSTS (production). **CSP is Report-Only** until observed on the real site (Next inlines scripts); enforce later. |
| Logging | `src/lib/security/log.ts` | One JSON line per event; credential-looking keys/values are redacted. |
| UI | `/integrations` | Honest provider status (nothing pretends to be connected), endpoints, 24-hour delivery counts. |
| Guard tests | `tests/security.test.ts` | No secret literals in source; service-role client only in the two intake routes; no server secret in client components; every API route authenticates itself. |

Not built (and shown as "not built" in the UI): Meta, TikTok, Google Calendar, LINE, OpenAI (its calls would bypass the AI budget guard). Schedule triggers and in-app events are wired in Milestone 7 (docs/16).

## 3. Environment matrix
| Variable | Required for | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | everything | public by design |
| `SUPABASE_SERVICE_ROLE_KEY` | webhooks, tick | server only; bypasses RLS; rotate if ever exposed |
| `WEBHOOK_MASTER_SECRET` | webhooks | ≥ 32 chars; changing it invalidates **all** endpoint secrets |
| `CRON_SECRET` | tick | ≥ 16 chars |
| `ANTHROPIC_API_KEY` | AI agents | |
Set them in Vercel → Project → Settings → Environment Variables (Production only). Never commit them; `.env.example` holds placeholders.

## 4. Migration order
Apply in file order in the Supabase SQL editor (or `supabase db push`): `…12 workflow_foundation`, `…13 workflow_drafts`, `…14 workflow_automation`, `…15 agent_orchestration`, `…16 multi_business`, `…17 integrations_security`, `…18 workflow_schedules` (see 16-workflow-automation.md). All are additive (no drops of existing data). Test first on a scratch project: `npm run test:db`.

## 5. Backups and restore
1. Before **every** production migration: `DB_URL=… scripts/backup.sh` (verifies the dump is readable). On Supabase Pro also enable Point-in-Time Recovery.
2. Restore drill (quarterly, see `07-backup-recovery.md`): new scratch project → run migrations → `pg_restore --data-only --disable-triggers` → open the dashboard.
3. Keep the dump off-site and encrypted. Secrets are not in the database, so a leaked dump exposes no webhook secret.

## 6. Rollback
* **Code:** redeploy the previous Vercel deployment (Deployments → ⋯ → Promote). Instant; no data change.
* **Database:** migrations are additive, so the old code keeps working with the new tables present — prefer rolling back code only. If a migration must be undone: take a backup, then run the matching file in `supabase/rollback/` (`…17` first, then `…14`). Rollback drops endpoints and logs.
* **Compromised secret:** webhook endpoint → Rotate in `/integrations`; whole master → change `WEBHOOK_MASTER_SECRET` and redeploy (all senders need new secrets); service key → rotate in Supabase and Vercel.

## 7. Go-live checklist (only after the owner says "deploy")
1. `npm run check` and `next build` green; `npm run test:db` green on a scratch database.
2. Backup taken (§5). Migrations applied in order (§4); confirm `/api/ready` shows `database: true`.
3. Env vars set (§3). Optional cron — add `vercel.json` (not committed, so it cannot surprise a deploy):
   ```json
   { "crons": [{ "path": "/api/workflows/tick", "schedule": "0 3 * * *" }] }
   ```
4. Deploy; check `/api/health`, `/api/ready`, log in, open `/integrations`.
5. Send one signed test event; confirm `accepted` in the delivery log and a second send shows `duplicate`.
6. Watch Vercel logs (`webhook`, `tick` events) and the browser console for CSP report-only violations (no report endpoint exists yet) for a week before enforcing CSP.

## 8. Sender example (Node)
```js
const ts = Math.floor(Date.now() / 1000), body = JSON.stringify({ hello: "world" });
const sig = "sha256=" + crypto.createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
await fetch(URL, { method: "POST", body, headers: { "X-Timestamp": ts, "X-Event-Id": "evt-123", "X-Signature": sig, "Content-Type": "application/json" } });
```
