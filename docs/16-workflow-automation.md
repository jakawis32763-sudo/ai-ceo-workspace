# 16 · Workflow automation: schedules and app events (Milestone 7)

Nothing here is deployed or applied to a live database.

## Triggers that now start workflows
| Trigger | Fired by | Idempotency key |
|---|---|---|
| `project_created`, `task_created` | the create actions on `/projects` | `event:<kind>:<row id>:<trigger id>` |
| `task_completed` | moving a task to *Completed* (form or drag-and-drop) | includes `completed_at`, so only a real transition fires |
| `approval_requested` | an agent task opens an approval | approval id |
| `approval_completed` | the owner's decision on `/approvals` | approval id |
| `task_overdue` | the tick worker: open tasks 1–14 days past due (Bangkok date) in workspaces that have such a trigger | `<task id>:<due date>` |
| `schedule` | the tick worker | `schedule:<trigger id>:<scheduled time>` |
| `webhook` | `/api/webhooks/{id}` (M6) | `webhook:<endpoint>:<event id>` |

Event emission (`src/lib/workflows/events.ts`) happens **after** the user's own change succeeded, never throws, and runs the workflow after the response is sent. A failure to start an automation is logged and never undoes or blocks the user's action. Only **active** workflows with an **enabled** matching trigger run; the filter is flat equality, no code.

## Schedules
Data only, Asia/Bangkok (UTC+7, no daylight saving): *every N minutes (15–1440)*, *daily at HH:MM*, *weekly on a weekday at HH:MM*. No cron strings.
* A new schedule is first **initialised** (its next time is computed, nothing fires).
* A due schedule fires **once**, then jumps to the first slot after now: a long outage never causes a burst of catch-up runs.
* The trigger row is advanced with a compare-and-set before enqueueing, so two overlapping ticks cannot both fire; the idempotency key is a second safety net.
* **Precision equals how often `/api/workflows/tick` is called.** Vercel Hobby cron is once a day, so a "09:00" schedule runs at the first tick after 09:00. For finer timing call the URL with `Authorization: Bearer $CRON_SECRET` from any external scheduler (or upgrade the plan). The UI says this next to the schedule.

## Database (migration `20261218000100_workflow_schedules.sql`)
Adds `workflow_triggers.next_run_at / last_fired_at` and three `service_role`-only functions: `system_due_schedule_triggers`, `system_advance_schedule_trigger`, `system_overdue_tasks`. Rollback: `supabase/rollback/20261218000100_workflow_schedules.down.sql`. Apply after `…17`.

## Not done
No timezone choice per workflow (fixed to Bangkok), no "run at most N per day" cap beyond the workflow's concurrency limit, and `task_overdue` is limited to the last 14 days by design.
