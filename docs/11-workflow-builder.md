# 11 · Visual workflow builder (Milestone 2)

Status: built, type-checked, linted, unit-tested, production build passes, editor checked in a browser with sample data.
**Not deployed. Migrations `20261212000100` and `20261213000100` have not been applied to the live Supabase project, so the
pages have not been exercised against a real database.**

## Where
| | |
|---|---|
| Pages | `/workflows` (list, create), `/workflows/[id]` (editor) — `src/app/(app)/workflows/` |
| Server actions | `actions.ts`: createWorkflow, saveDraft, publishWorkflow, setWorkflowStatus, restoreVersionToDraft, makeVersionCurrent, runWorkflowNow, archiveWorkflow |
| Editor model, compiler, validation, preview, diff | `src/lib/workflows/builder/` (pure, no server imports) |
| Draft storage | migration `20261213000100_workflow_drafts.sql` (`workflow_drafts`, `save_workflow_draft`) |

## How it connects to the engine
The editor document (`BuilderGraph`) is compiled into a normal engine definition and validated with the **same**
`parseDefinition` and the same action parameter schemas the runner uses (`action-specs.ts`, shared by browser and server).
Publishing calls the M1 `publish_workflow_version` RPC; "Run now" calls `startManualExecution` + `runExecution`.
Nothing in the builder bypasses the engine's validation, RLS, state machine or audit trail.

* **Trigger node** → the workflow's single `workflow_triggers` row (kind + flat equality filter), synced on publish.
* **Action node** → one step. Per-node retry policy, time limit, on-failure behaviour and optional "run only if" condition.
* **Condition branch** → two lanes of steps guarded by the condition and its negation (`when` / `{not: …}` plus a `group`
  tag `"<branch>:then|else"` the engine ignores). Opening any stored definition rebuilds the branches from that tag, and
  definitions not made in the builder open as plain steps.
* **Validation** (live): builder rules (unique/valid step keys, branches need steps and comparisons, filters) then the
  engine's strict validation; each problem is shown on the node that caused it. Publish is blocked while errors exist.
* **Drafts**: one per workflow, saved with an optimistic revision check, so a second tab cannot silently overwrite it.
  Autosave churn is not written to the audit log; publish/activate/disable/rollback are.
* **Versions**: publishing freezes the compiled definition as version n+1 (no-op if nothing changed). Per version: see the
  step diff against the previous one, open it as the draft, or make it current (rollback). Runs already started keep the version
  they started with. The trigger is a workflow-level setting and is not rolled back with a version.
* **Execution preview**: a pure dry run of the compiled definition with a chosen input — which steps run, are skipped, or
  would fail parameter validation, with resolved parameters. It performs nothing. Values that only exist after a real run
  (e.g. a created task's id) are shown as unknown ("depends on run"), never invented.
* **Run now / history**: confirms first, runs the published version, and the History tab lists real executions and step runs.

## Known limits (honest list)
* Event triggers are stored but the app does not emit those events yet, so they never fire on their own (the editor says so).
  `schedule` and `webhook` triggers are listed as not available and cannot be published.
* Only `log` and `create_task` exist as actions. A retry back-off is stored, but nothing resumes a run automatically yet
  (no scheduler): after "retry scheduled" the run waits until a worker is added.
* No drag-and-drop or free-form node canvas: steps are ordered with Up/Down and + buttons (keyboard accessible); branches
  cannot be nested; no approval or AI-agent nodes.
* The server actions and pages are verified by type-check, build and the SQL tests for the RPCs they call, not by an
  end-to-end session against Supabase.

## Rollback
Additive. Remove the `/workflows` routes and nav entry, then drop `workflow_drafts` and `save_workflow_draft`. The engine
change (`not` conditions, optional `group`) is backward compatible with every M1 definition.
