# Milestone 5 — Executive Dashboard and UX

`/dashboard` keeps everything it had (briefing, key figures, daily focus, recurring income, per-workspace summary, activity, deadlines, decisions, roadmap) and adds sections, reachable from a chip bar that scrolls on small screens.

| Section | Data (all persisted) |
| --- | --- |
| Needs attention (notifications) | overdue tasks, past-due projects, pending approvals (age), failed and paused workflow runs, failed/blocked agent runs, overdue receivables, AI budget level, brands awaiting confirmation |
| Key figures | unchanged |
| Business overview | per business: income this month, revenue target % (from the business profile, only if set), open projects/tasks, overdue, pending approvals |
| Workflow monitoring | active workflows, runs and failure rate over 14 days, status bar, recent runs linking to the workflow |
| AI activity | monthly budget meter, agent runs and cost over 7 days by status, most active agents |
| Pending approvals | oldest first, with age |
| Analytics | income vs expenses for 6 months, tasks completed per week for 8 weeks (server-rendered SVG, no chart library) |

## Notes
- Notifications are **derived** on every load, not stored: nothing is invented and an item disappears when its cause is fixed. There is no read/dismiss state, no e-mail or push.
- Shaping logic is pure and tested in `src/lib/dashboard/model.ts`; the page only loads rows and renders.
- Tables from newer milestones (workflows, agent runs) are read defensively: if a migration is not applied in the database, that section says so instead of breaking the page.
- Everything respects the workspace scope switcher and demo mode; reads go through the signed-in user's RLS, so each person sees only their businesses.
- Accessibility: sections are landmarks with headings, charts have text alternatives, meters use `role="meter"`, links are real anchors.
- Checked in a browser at 375 px (no horizontal overflow, long titles truncate) and 1280 px using sample data on a temporary page that was removed. The live dashboard itself needs a signed-in Supabase session and was not opened.
- Limits: analytics use documented gross amounts, not a formal P&L; series and lists are capped (200 runs/executions, 50 approvals).
