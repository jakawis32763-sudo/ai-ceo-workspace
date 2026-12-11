# Milestone 4 — Multi-business management

The four businesses are existing workspaces; nothing was created or moved.

| Business | Workspace (code) | Business key |
| --- | --- | --- |
| Fairy Nails & Spa | B | `fairy_nails_spa` |
| KWANJAI FARM | C | `kwanjai_farm` |
| Baan Suksamran | E | `baan_suksamran` |
| Bang Chan Community | F | `bang_chan_community` |

Personal & Freelance (A), the company (D) and 3D Studio (G) keep their own keys and are listed but **not** added into consolidated totals.

## What already isolated businesses (unchanged)
Row Level Security on every table via `can_read_ws / can_write_ws / can_admin_ws`. Org owner/admin inherit every workspace; editors and viewers see only
workspaces they are members of. Composite foreign keys stop a record linking to another workspace's client, project or brand.

## What this milestone adds
- **Business identity** — `workspaces.business_key` (unique per organisation), set by `infer_business_key()` on insert and backfilled once for existing rows where the match is unambiguous. Only the organisation owner can change it afterwards.
- **Business-specific settings** — a validated profile per business stored under `workspaces.settings.profile` through `set_workspace_profile()` (admin only, object, ≤ 8 KB). Shapes are strict per business (`src/lib/business/registry.ts`): Baan (units, leads, channels, target), Fairy (hours, services, booking channels, target), Kwanjai (products, channels, delivery areas, target), Bang Chan (village, meeting day, office hours, notes — no money fields, citizen records stay off).
- **Memberships and roles** — `/businesses/[code]`: list (admins only, with e-mail), add by e-mail, change role, remove. The previous policy let any workspace admin write any membership row (including granting owner/admin); now a workspace admin manages editors and viewers only, and only organisation owner/admins grant admin. The `owner` role is never grantable at workspace level. `add_workspace_member` answers the same way for unknown e-mails (no account probing). Membership changes are audited.
- **Permission matrix** — `src/lib/business/permissions.ts`, shown on each business page, tested as monotonic and aligned with the SQL rules.
- **Projects and tasks** — unchanged and already per workspace; the business page shows open counts and links to the existing module.
- **Executive report** — `/reports`: one block per business (income, expenses, net, received, open projects/tasks, overdue, done this month, pending approvals, agent runs and AI cost, optional revenue-target %), month picker, totals over the four businesses only. Figures come from the signed-in user's own RLS-filtered reads, so a person with access to one business sees a report of one business. Money is never added across currencies. Management view only; formal accounting stays per workspace.

## Limits / not done
- Members must already have an account; there are no invitations by e-mail.
- Removing a member does not unassign tasks (tasks have no assignee column).
- The report is computed in the page from several reads; very large ledgers would need a database function.
- The existing SQL tests 10/20/30 were not re-run (they need `psql`, absent on this machine); the new and workflow/agent SQL tests ran on PGlite.

## Deploying (not done)
Apply `supabase/migrations/20261216000100_multi_business.sql`. It replaces the `workspace_members` write policy; confirm nobody relies on a workspace admin granting admin directly.
