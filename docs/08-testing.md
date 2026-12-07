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

* profile creation trigger; owner bootstrap (4 workspaces, 9 brands, Fairy Cafe absent, Trust Home pending, provisional 10,000 THB, no invented tax ID, no ledger rows) and idempotency
* ledger: generated net amount, settled-date rule, negative amounts rejected
* cross-workspace links rejected (brand→client, ledger→client)
* audit log written and not editable/deletable
* a stranger sees nothing and cannot insert
* an editor with access to Workspace A only cannot see Village (C) data, cannot hard-delete, cannot change legal details, cannot load demo data
* demo data labelled and fully removable without touching real rows

## Phase 1 verification log (2026-12-07)

* typecheck, lint, 19 unit tests, production build: pass
* database tests on PostgreSQL 16: pass (and confirmed to fail when an assertion is broken)
* UI: login (desktop + mobile) rendered against the real app with server-side validation; signed-in pages (dashboard, finance, brands, projects, a roadmap module, mobile menu) rendered at 1366 px and 390 px against a throwaway HTTP stub of the Supabase API — no console errors, no horizontal overflow
* **Not yet verified:** the full sign-in → bootstrap → create/edit flow against a real Supabase project (Supabase Auth/PostgREST could not run in the build environment). Run the checklist below once after installation.

## Manual acceptance checklist

1. Sign in → dashboard shows workspaces A–D, Trust Home confirmation banner, 10,000 THB provisional recurring income.
2. Add a client in A, a brand linked to it, a project and a task due today → dashboard counts update.
3. Try to create a brand in D linked to the A client → friendly error.
4. Record an expected income in D, mark it received → Finance and dashboard move it from receivables to received.
5. Switch scope to C → only village data shown.
6. Settings → load demo data → `[DEMO]` rows appear; turn off → they are gone, your data remains.
7. Settings → activity log lists each change.
8. Repeat 1–2 on a phone.
