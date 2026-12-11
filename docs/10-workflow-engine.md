# 10 · Workflow engine (Milestone 1: foundation)

Status: built and tested locally. **Not deployed, and the migration has not been applied to the live Supabase project.**

## What exists
| Area | Where |
|---|---|
| Tables, RLS, state-machine guards, audit, RPCs | `supabase/migrations/20261212000100_workflow_foundation.sql` |
| Definition schema (strict zod), data-only expressions, retry policy | `src/lib/workflows/schema.ts`, `expr.ts`, `retry.ts` |
| Action registry (`log`, `create_task`) | `src/lib/workflows/actions.ts` |
| Runner (claim, steps, retry, timeout, recovery) | `src/lib/workflows/runner.ts`, `store.ts` |
| Manual run, event fan-out, publish | `src/lib/workflows/dispatch.ts` |
| Tests | `tests/workflows.test.ts` (32), `supabase/tests/40_workflows.test.sql` |

## Data model
`workflows` (header, soft delete, `max_concurrency`) → `workflow_versions` (immutable JSON definition + checksum; a new
publish makes version n+1 and moves `current_version_id`) → `workflow_triggers` (kind + filter config) →
`workflow_executions` (durable state, pinned to the version it started with) → `workflow_step_runs` (one row per step).
Every row has `workspace_id`; composite FKs make cross-workspace references impossible; RLS uses the existing
`can_read_ws` / `can_write_ws`.

## Execution states
`queued → running → completed | failed | cancelled`, `running → queued` (retry back-off or release), `waiting_approval`
is reserved in the enum and transitions (used from Milestone 3). Terminal states are final (trigger-enforced).
Workflow status: `draft | active | disabled`; only `active` workflows accept executions.

## Reliability rules
* **Idempotency:** `unique (workflow_id, idempotency_key)`. Manual runs use `manual:<caller key>`, events use
  `event:<kind>:<eventId>:<triggerId>`. A repeated key returns the original execution and never queues another.
* **Step idempotency:** each step receives the stable key `<executionId>:<stepKey>`; `create_task` derives a
  deterministic task id from it, so a retry after a crash cannot create a second task.
* **No duplicate runs:** `claim_workflow_execution` takes a lease (`locked_by`, `lease_until`); all writes by the
  worker are fenced on `locked_by` and `status = 'running'`. A cancelled/stolen run stops at the next heartbeat.
* **Recovery:** a `running` execution whose lease expired is claimable again; finished steps are reused, the
  interrupted step counts as an attempt (so crash loops end at `maxAttempts`).
* **Retry:** per step `maxAttempts` (1-10), fixed/exponential back-off with +-20% jitter. The wait is stored
  (`run_after`, `next_attempt_at`) — nothing sleeps in memory. `PermanentError` and invalid parameters never retry.
* **Timeouts:** per step (default 30 s) and per execution (default 10 min); a timed-out step is retryable.
* **Concurrency:** `workflows.max_concurrency`, checked under a row lock on the workflow.
* **Audit:** workflows, versions and triggers via the existing `audit_row`; executions log creation and every
  status change (not heartbeats) to the append-only `activity_log`.

## Safety
Definitions are data: unknown keys are rejected, actions come from an allow-list registry, parameters are validated
against each action's schema (again after references are resolved), references can only read `input.*` or earlier
steps, prototype paths are blocked, conditions are fixed comparisons. There is no `eval`. Actions that do not run yet
(notifications, AI generation, integrations, approvals) are **not registered**, so a definition naming them is rejected.

## Not in Milestone 1
No scheduler/cron (M2), no webhook endpoint or signature check (M2), no approval checkpoints or templates (M3), no UI
(M4), no AI-agent or integration actions. Nothing calls `runExecution` automatically yet: a worker route (Vercel Cron +
`SUPABASE` session) is added in M2. Event dispatch (`fireEvent`) is not wired into the existing task/project actions yet.
`supabase/run_all_in_one.sql` was already behind the migration folder and is unchanged.

## Applying and rolling back
Apply the migration only after review (SQL editor, once). It is additive; rollback = drop the five `workflow_*`
tables, the three functions, the three enums and the guard functions (no existing table was altered).
