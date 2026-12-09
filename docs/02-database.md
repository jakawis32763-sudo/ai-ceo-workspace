# 02 · Database

Migrations live in `supabase/migrations` and run in filename order.

| File | Contents |
|---|---|
| `20261207000100_foundation.sql` | enums, profiles, organizations, members, workspaces, access helpers, clients, brands, projects, tasks, RLS |
| `20261207000200_finance_core_audit.sql` | ledger_entries, recurring_items, activity_log + audit trigger |
| `20261207000300_bootstrap_and_demo.sql` | `bootstrap_owner()`, `load_demo_data()`, `clear_demo_data()` |
| `20261208000100_calendar_events.sql` | `events` (kind, start/end, all-day, repeat none/daily/weekly/monthly), RLS, audit; demo cleanup includes events |
| `20261208000200_api_grants.sql` | explicit privileges for the `authenticated` role (works even if the project was created without automatic API grants); audit log stays read-only |
| `20261210000100_ai_budget.sql` | `ai_budget_settings` (owner-only), append-only `ai_usage` ledger written only by `record_ai_usage()`, approval revisions (`revision_requested`, `revision_of`, `revision_no`) |
| `20261211000100_seven_workspaces.sql` | first sign-in creates seven workspaces (A–G), one per business; existing organizations are not changed |
| `20261209000100_agents_memory_approvals.sql` | Phase 3: `agent_settings`, `conversations`, `messages` (append-only), `agent_tasks`, `approval_requests` (decision is final, content immutable, only owner/admin decide), `memories` (agent inferences are born `proposed`), RLS, audit |

## Relationship diagram (Phase 1)

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : has
  AUTH_USERS ||--o{ ORGANIZATIONS : owns
  ORGANIZATIONS ||--o{ ORG_MEMBERS : has
  ORGANIZATIONS ||--o{ WORKSPACES : "A freelance · B 3D · C village · D company"
  WORKSPACES ||--o{ WORKSPACE_MEMBERS : grants
  WORKSPACES ||--o{ CLIENTS : contains
  WORKSPACES ||--o{ BRANDS : contains
  WORKSPACES ||--o{ PROJECTS : contains
  WORKSPACES ||--o{ TASKS : contains
  WORKSPACES ||--o{ LEDGER_ENTRIES : "own ledger"
  WORKSPACES ||--o{ RECURRING_ITEMS : contains
  CLIENTS ||--o{ BRANDS : "same workspace"
  CLIENTS ||--o{ PROJECTS : "same workspace"
  BRANDS ||--o{ PROJECTS : "same workspace"
  PROJECTS ||--o{ TASKS : "same workspace"
  CLIENTS ||--o{ LEDGER_ENTRIES : "same workspace"
  PROJECTS ||--o{ LEDGER_ENTRIES : "same workspace"
  RECURRING_ITEMS ||--o{ LEDGER_ENTRIES : "actuals recorded from"
  WORKSPACES ||--o{ ACTIVITY_LOG : "audited (no FK, survives deletes)"
```

"same workspace" = composite foreign key `(child.x_id, child.workspace_id) → parent(id, workspace_id)`.

## Access model

`ws_role(workspace)` returns the caller's effective role:

* org **owner/admin** → that role in every workspace of the org;
* otherwise → explicit `workspace_members` role, or none.

| Action | Required |
|---|---|
| read | any role |
| insert / update | owner, admin, editor |
| hard delete | owner, admin (editors archive/cancel instead) |
| workspace legal details | owner, admin |
| activity_log | read only; written by trigger |

## Ledger rules

* `net_amount = gross_amount + vat_amount − wht_amount` (generated column).
* amounts ≥ 0, WHT ≤ gross + VAT, `settled` requires `settled_date`.
* `income_class` (e.g. Section 40 category) is nullable and never filled automatically.
* Cancelled entries are kept (status `cancelled`) for audit.

## Planned tables (later phases)

| Phase | Tables |
|---|---|
| 2 (remaining) | task_comments, task_attachments, task_revisions, time_entries |
| 3 | agents, agent_runs, agent_tasks (delegation graph), approval_requests, memories, memory_events |
| 4 | documents (quotation/invoice/receipt/tax invoice/PO), document_lines, document_sequences, tax_certificates, files |
| 5 | social_accounts, posts, post_variants, publish_attempts, media_assets, metrics_daily |
| 6 | models_3d, model_versions, materials, print_jobs, cost_settings |
| 7 | correspondence, meetings, meeting_minutes, village_projects, sensitive_records (encrypted, gated) |

## Type generation

Row types are hand-written in `src/lib/types.ts`. After linking a project:
`npx supabase gen types typescript --linked > src/lib/database.types.ts`.
