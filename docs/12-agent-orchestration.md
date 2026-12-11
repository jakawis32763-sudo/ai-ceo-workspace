# Milestone 3 — AI Agent Orchestration

Agents are still **drafters**: they read scoped data, write text, and anything that matters waits for the owner. This milestone adds a
manager, per-role configuration, tracked runs, enforced permissions and an approval gate that the Workflow Engine can wait on.

## Pieces

| Piece | Where |
| --- | --- |
| Agent Manager UI | `/agents/manager` (overview, providers, recent runs), `/agents/manager/[key]` (configure + tracked test run) |
| Role configuration | `agent_settings` (+ columns) → `effectiveConfig()` in `src/lib/agents/orchestration/config.ts` |
| Permission check | `authorizeRun()` in `permissions.ts` — one function, called before any AI call |
| Scoped tools | `tool-defs.ts` (catalogue), `tool-runner.ts` (read-only, one workspace, row/char caps) |
| Run tracking | `agent_runs` table (RLS, state machine trigger, audit trigger) |
| Orchestrator | `runAgent()` / `settleRunForApproval()` in `run-agent.ts` |
| Workflow integration | action `run_agent`; step status `waiting_approval`; `AwaitApprovalError` |
| Providers | `providers.ts` (status only; calls go through the existing budget guard) |

## Run lifecycle

1. **Replay** — a request with an existing idempotency key returns that run (no second AI call).
2. **Permission** — disabled · wrong workspace kind · workspace not granted · autonomy < 2 · sensitive data off → recorded as `denied`, AI never called.
3. **Daily limit** — `max_runs_per_day` (Asia/Bangkok day) → `denied`.
4. **Run row** `running`, with a `config_snapshot` of what it was authorised under.
5. **Scoped tools** — only the tools the config lists, each filtered by `workspace_id` on top of RLS. A failing tool is logged and skipped.
6. **AI call** — only through `guardedComplete` (monthly budget, duplicate and depth guards, usage ledger). Tier and answer length come from the config.
7. **Gate** — if approval is required (owner switch, role with approval kinds, or autonomy < 4) an `approval_requests` row is created and the run becomes `awaiting_approval`. If the request cannot be created the output is **withheld** and the run fails.
8. **Decision** — `decideApproval` calls `settleRunForApproval`: approved → `succeeded`, rejected/revision → `rejected`; a waiting workflow execution is re-queued and continued.

## Workflow integration

`run_agent` params: `{agent, instruction, brandId?}`. Step output: `{runId, text}` (usable as `{{steps.<key>.text}}`).
When approval is needed the step throws `AwaitApprovalError`: the step and the execution become `waiting_approval`, **no retry attempt is used**,
the execution cannot be claimed, and nothing after the step runs. After the decision the execution is re-queued; the step re-reads the run by
its key (`<execution>:<step>:a<attempt>`) and either continues with the approved text or fails permanently when rejected. Provider outages are retried
by the normal retry policy (a new attempt = a new run); budget stops and permission denials are permanent.

## Guarantees and limits

- Agents never get tools for money, tax, bank, citizen data or secrets; the tool list is a closed catalogue.
- Owner "extra instructions" are placed **below** the safety rules and labelled as unable to override them; workspace data is labelled as facts, not instructions.
- Only Anthropic is used. An OpenAI key is shown as "connected, not used" because its calls would bypass the budget guard.
- Agent configuration can be changed by the owner only (existing RLS); a workspace viewer cannot change it or start runs.
- Runs and their status changes are audited (`activity_log`), without prompt or result text. Runs cannot be deleted.
- A `running` run whose worker died stays `running` (no auto-cleanup yet); the next retry creates a new run.
- Revision requests on a run-based approval close the run as rejected (there is no task to re-queue).
- Not built: tool use by the model itself (agents get a read-only data snapshot, not a function-calling loop), per-agent monthly budgets, cron-driven resumption.

## Deploying (not done)

Apply `supabase/migrations/20261215000100_agent_orchestration.sql` (additive; adds a value to `workflow_step_status`). No new environment variables.
