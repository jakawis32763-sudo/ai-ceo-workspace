# AI CEO Workspace

Personal multi-business operating system for one owner running several roles: freelance creative work, a 3D studio in development, village administration and the family company **บริษัท ส.บุญประเสริฐศิลป์ จำกัด**.

**Stack:** Next.js 15 · TypeScript · Tailwind CSS v4 · Supabase (Auth, PostgreSQL, Row Level Security) · zod · Vitest

## Status: Phases 1–2 complete (Foundation, Project management)

Working with real database persistence:

* Email/password auth, protected routes, first-sign-in bootstrap
* Four separate workspaces (A Freelance · B 3D Studio · C Village · D Company), enforced by RLS and composite foreign keys
* Workspace switcher (All businesses / A / B / C / D) on every page
* **CEO Dashboard**: briefing, active/delayed projects, tasks due/overdue, monthly income/expenses/net, receivables, recurring income, per-workspace management summary, recent activity
* **My Clients**, **Brand Workspaces** (identity, colors, fonts, tone, audience, strategy, preferences, project history; Trust Home confirmation flow)
* **Projects & WIP**: list, drag-and-drop **Kanban**, **Timeline**, inline status, progress and deadlines
* **Calendar**: month / week / day views merging events, task due dates, project deadlines and payment dates; events with daily/weekly/monthly repeats; rule-based **daily focus plan** (suggestions only — nothing is changed automatically)
* **Finance**: one ledger per workspace, VAT/WHT fields, expected vs settled, receivables, recurring items (provisional village income)
* **Settings**: company/legal details (never pre-filled), demo mode, integration status, append-only activity log
* Responsive layout with mobile drawer navigation

Modules for Phases 3–8 appear in the navigation with a phase tag and an honest "planned" page — no mock numbers.

## Quick start

```bash
npm install
cp .env.example .env.local     # add Supabase URL + anon key
npm run dev
```
Full guide: [docs/06-installation.md](docs/06-installation.md).

## Documentation

| | |
|---|---|
| [01 Implementation plan](docs/01-implementation-plan.md) | inspection, architecture, roadmap, credentials, security risks, **assumptions to confirm** |
| [02 Database](docs/02-database.md) | ER diagram, access model, ledger rules, planned tables |
| [03 AI agents](docs/03-agents-architecture.md) | orchestrator, registry, delegation, autonomy (design) |
| [04 AI memory](docs/04-memory-architecture.md) | memory model and rules (design) |
| [05 Integrations](docs/05-integrations.md) | API adapters and what each needs |
| [06 Installation](docs/06-installation.md) | setup and deploy |
| [07 Backup & recovery](docs/07-backup-recovery.md) | dumps, restore, retention |
| [08 Testing](docs/08-testing.md) | test commands, coverage, acceptance checklist |

## Project layout

```
supabase/migrations/   SQL schema, RLS, bootstrap & demo functions
supabase/tests/        database behaviour tests (+ auth stub for plain Postgres)
scripts/test-db.sh     runs migrations + DB tests on a fresh database
src/middleware.ts      session refresh + auth gate
src/lib/               context, finance math, validation, labels, nav
src/components/        UI primitives, forms, shell
src/app/(auth)/        login
src/app/(app)/         dashboard, clients, brands, projects, finance, settings, roadmap modules
tests/                 unit tests
```

## Ground rules built into the code

* Personal and company finances are never merged into one formal report.
* No invented tax IDs, addresses, bank details or signatures.
* Sample data exists only in demo mode, flagged `is_demo` and labelled `[DEMO]`.
* Secrets stay on the server; the browser only gets the Supabase anon key.
* The owner has final control: consequential AI actions require approval (Phase 3, built: Approval Center).
