# 01 · Implementation plan

## 1. Inspection result (2026-12-07)

The working directory was **empty**: no existing code, dependencies, database or git history. Nothing was deleted.
Tooling found: Node 22, npm 10, PostgreSQL 16 binaries (used for database tests). No Docker daemon, so the
Supabase CLI local stack cannot run in this environment.

## 2. Architecture

```
Browser ──► Next.js 15 (App Router, TypeScript, Tailwind v4)
             ├─ middleware.ts         session refresh + auth gate
             ├─ Server Components     read data with the user's JWT (RLS applies)
             ├─ Server Actions        zod validation → Supabase write → audit trigger
             └─ lib/                  context (org/workspace/scope), finance math, validation
                      │
                      ▼
           Supabase  ├─ Auth (email + password)
                     ├─ PostgreSQL + Row Level Security  ← the security boundary
                     ├─ Storage (Phase 4)
                     └─ Edge/cron jobs (Phase 8)
                      │
                      ▼
           AI orchestration layer (Phase 3) — provider-independent adapter:
           Claude / OpenAI keys only on the server.
```

Key decisions

| Decision | Why |
|---|---|
| **Organization → Workspace → records** with `workspace_id` on every business row | Enforces the four financial boundaries (A Freelance, B 3D, C Village, D Company) at database level, even with one user. |
| **RLS is the security boundary**, not the UI | A bug in a page cannot leak another workspace's data. Tested in `supabase/tests`. |
| **Composite foreign keys** `(x_id, workspace_id)` | A brand, project, task or ledger row physically cannot point to a client in another workspace. |
| **Org editors/viewers get no implicit workspace access** | An assistant can be given Workspace A without ever seeing Village (C) or Company (D) data. |
| **Append-only audit log** written by a security-definer trigger | Complete activity history; users cannot edit or delete it. |
| **Management summary ≠ accounting report** | The dashboard shows per-workspace rows side by side; formal reports (Phase 4) accept one workspace only. |
| **Demo data is flagged (`is_demo`) and labelled `[DEMO]`** | Can be loaded and fully removed; excluded from queries when demo mode is off. |
| **Unbuilt modules say so** | Navigation shows `P2…P8`; their pages list planned features and show no numbers. |

## 3. Database relationship diagram

See [02-database.md](02-database.md).

## 4. Roadmap and status

| Phase | Scope | Status |
|---|---|---|
| **1 Foundation** | Next.js + Supabase setup, auth, schema & migrations, RLS, workspace architecture, navigation, CEO Dashboard, clients, brand workspaces, minimal projects/tasks list, per-workspace ledger + recurring items, settings, audit log, demo mode, responsive UI | **Done** (see "Verification" below) |
| 2 Project management | Kanban (drag & drop), timeline, calendar (day/week/month), events table, recurring events, task comments/attachments/revisions, time tracking, workload & daily planning | Next |
| 3 AI agent team | Agent registry (23 agents), orchestrator, delegation graph, chat, memory system, Approval Center, autonomy levels | Planned — design in [03](03-agents-architecture.md), [04](04-memory-architecture.md) |
| 4 Finance | Invoices / quotations / receipts / tax invoices with numbering & PDF, VAT & WHT registers, 50 ทวิ archive, Section 40 classes, P&L / cash flow per workspace, accountant export, File Manager (Storage) | Planned |
| 5 Social media | Brand social accounts, calendar, composer, media library, official-API publishing + manual workflow, analytics | Planned — see [05](05-integrations.md) |
| 6 3D Studio | Model library & versions, cost calculator, quotations, production tracking, app adapters | Planned |
| 7 Administration | Correspondence register, meetings/minutes, community calendar, village projects, gated sensitive-data module | Planned |
| 8 Automation | Notifications, scheduled workflows, proactive monitoring, cross-agent flows | Planned |

After each phase: `npm run check`, `npm run test:db`, manual responsive check, docs update.

## 5. Integrations that need credentials

| Integration | Needed for | What the owner must provide |
|---|---|---|
| Supabase | Everything | Project URL + anon key (Phase 1) |
| Anthropic / OpenAI | Phase 3 | API keys (server env only) |
| Google Calendar | Phase 2 sync | Google Cloud OAuth client |
| Meta Graph API (FB Pages, Instagram) | Phase 5 | Meta app, business verification, page tokens |
| TikTok Content Posting API | Phase 5 | Approved TikTok developer app (audit required for public posting) |
| YouTube Data API, LINE OA Messaging API, Threads, X, LinkedIn, Pinterest | Phase 5 | Each platform's developer app + OAuth |
| Bambu Studio / ZBrush / Blender | Phase 6 | No public cloud API → local file-based adapters + manual steps |
| Thai civil registration | Never by default | Requires lawful written authorization; not integrated |

## 6. Security risks and mitigations

| Risk | Mitigation |
|---|---|
| Cross-workspace data leakage (personal vs company) | RLS per workspace, composite FKs, scoped queries, tests |
| Leaked secret keys | Only `NEXT_PUBLIC_*` (anon) reaches the browser; `serverEnv()` throws in the browser; no service-role key used in Phase 1 |
| Unauthorized sign-ups | `ALLOW_SIGNUP=false` by default; also disable sign-ups in Supabase Auth settings |
| Tampering with history | Append-only `activity_log`, no update/delete policies |
| Sensitive citizen data (Workspace C) | Not stored; `sensitive_data_enabled=false`; Phase 7 adds explicit authorization, encryption, access logs, retention |
| AI acting without consent | Phase 3 Approval Center; publishing, sending documents, payments, deletions, tax submissions always need approval |
| Fabricated finance/tax data | No seeded money except the owner-stated provisional 10,000 THB template; income class never auto-filled; tax helpers labelled as helpers |
| Open redirect after login | `next` parameter restricted to same-site paths |

## 7. Assumptions — please confirm

1. **Traditional Stucco Craft of Mueang Phetchaburi** and **Chang Pun Pan Phetchaburi** were placed in the **company workspace (D)**. If either is a freelance content client, edit the brand (or tell me and I will move it with a migration).
2. **The Trust Home** is in Workspace A with status *pending confirmation*; the dashboard asks you to confirm or keep it inactive.
3. Company **VAT registration, tax ID, address and bank details are blank** until you enter them in Settings.
4. Village headman income is a **provisional recurring template** (10,000 THB/month) in Workspace C; actual payments are recorded as ledger entries.
5. UI language is English with Thai names; a full Thai UI translation is planned alongside Phase 4 documents (Thai/English).
6. Default currency THB; dates computed in Asia/Bangkok; Buddhist-era display via the `th-TH` locale.
