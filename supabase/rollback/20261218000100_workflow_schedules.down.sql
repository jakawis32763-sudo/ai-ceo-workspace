-- Rolls back 20261218000100_workflow_schedules.sql. Schedule triggers stop firing; their config rows are kept. Back up first.
drop function if exists public.system_overdue_tasks(int);
drop function if exists public.system_advance_schedule_trigger(uuid, timestamptz, timestamptz, boolean);
drop function if exists public.system_due_schedule_triggers(int);
drop index if exists public.workflow_triggers_due_idx;
alter table public.workflow_triggers drop column if exists last_fired_at, drop column if exists next_run_at;
