# 08 · Testing

| Command | What it checks |
|---|---|
| `npm run typecheck` | TypeScript strict mode |
| `npm run lint` | ESLint (Next.js rules) |
| `npm test` | Vitest unit tests: finance math (income/received/WHT/receivables, recurring income, VAT/WHT helpers), Bangkok dates, zod validation |
| `npm run test:db` | Applies all migrations to a fresh PostgreSQL database with a minimal Supabase auth stub, then runs `supabase/tests/*.test.sql` |
| `npm run check` | typecheck + lint + unit tests |

`test:db` uses libpq variables: `PGHOST=localhost PGUSER=postgres npm run test:db`.

## Database tests cover

* profile creation trigger; owner bootstrap (4 workspaces, 9 brands, Fairy Cafe absent, Trust Home active, provisional 10,000 THB, no invented tax ID, no ledger rows) and idempotency
* ledger: generated net amount, settled-date rule, negative amounts rejected
* cross-workspace links rejected (brand→client, ledger→client)
* audit log written and not editable/deletable
* a stranger sees nothing and cannot insert
* an editor with access to Workspace A only cannot see Village (C) data, cannot hard-delete, cannot change legal details, cannot load demo data
* demo data labelled and fully removable without touching real rows
* calendar events: audited, end-before-start rejected, invisible to strangers

## Phase 1 verification log (2026-12-07)

* typecheck, lint, 19 unit tests, production build: pass
* database tests on PostgreSQL 16: pass (and confirmed to fail when an assertion is broken)
* UI: login (desktop + mobile) rendered against the real app with server-side validation; signed-in pages (dashboard, finance, brands, projects, a roadmap module, mobile menu) rendered at 1366 px and 390 px against a throwaway HTTP stub of the Supabase API — no console errors, no horizontal overflow
* **Not yet verified:** the full sign-in → bootstrap → create/edit flow against a real Supabase project (Supabase Auth/PostgREST could not run in the build environment). Run the checklist below once after installation.

## Phase 2 verification (2026-12-08)

* 28 unit tests (adds calendar repeat expansion incl. month-end clamping, Bangkok time, merged calendar items, month/week grids, daily-plan ordering/capacity/progress)
* database tests incl. events; typecheck, lint, production build pass
* Kanban, calendar (month/day) and timeline rendered at 1366 px and 390 px against the Supabase stub — no overflow or console errors; a drag-and-drop fired the server action in a real browser. Persistence of a moved card against a real database is part of the manual checklist.

## Manual acceptance checklist

1. Sign in → dashboard shows workspaces A–D, 10,000 THB provisional recurring income.
2. Add a client in A, a brand linked to it, a project and a task due today → dashboard counts update.
3. Try to create a brand in D linked to the A client → friendly error.
4. Record an expected income in D, mark it received → Finance and dashboard move it from receivables to received.
5. Switch scope to C → only village data shown.
6. Settings → load demo data → `[DEMO]` rows appear; turn off → they are gone, your data remains.
7. Settings → activity log lists each change.
8. Repeat 1–2 on a phone.
9. Projects → Kanban: drag a task to another column, reload — it stays; on a phone use the small status menu on the card.
10. Calendar: add a weekly event, check it repeats in Month view; open Day view and read the suggested focus plan; delete the event.


## Phase 3 verification
- `supabase/tests/20_agents.test.sql`: settings, append-only messages, workspace isolation, approval flow, memory rules (mutation-checked).
- `tests/agents.test.ts`: 19 unit tests (registry, policy, prompts, plan parsing, provider adapter). Total 47 passing; typecheck, lint, build clean.
- UI pages screenshotted at desktop and mobile widths against a stub; live AI calls untested.
