-- Milestone 7 · schedule triggers and overdue-task events. Additive. Worker-only (service_role) functions.
alter table public.workflow_triggers
  add column next_run_at   timestamptz,
  add column last_fired_at timestamptz;
create index workflow_triggers_due_idx on public.workflow_triggers (next_run_at) where enabled and kind = 'schedule';

-- Due schedule triggers of active workflows. next_run_at null = never initialised (the worker computes it without firing).
create or replace function public.system_due_schedule_triggers(p_limit int default 20)
returns table (id uuid, workflow_id uuid, workspace_id uuid, config jsonb, next_run_at timestamptz)
language sql stable security definer set search_path = public as $$
  select t.id, t.workflow_id, t.workspace_id, t.config, t.next_run_at
    from public.workflow_triggers t
    join public.workflows w on w.id = t.workflow_id and w.workspace_id = t.workspace_id
   where t.kind = 'schedule' and t.enabled and w.status = 'active' and w.deleted_at is null and w.current_version_id is not null
     and (t.next_run_at is null or t.next_run_at <= now())
   order by t.next_run_at nulls first
   limit least(greatest(p_limit, 1), 100)
$$;

-- Compare-and-set: only the worker that still sees `p_expected` moves the trigger forward, so two overlapping ticks never double-fire.
create or replace function public.system_advance_schedule_trigger(p_trigger uuid, p_expected timestamptz, p_next timestamptz, p_fired boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_next <= now() - interval '1 minute' or p_next > now() + interval '400 days' then
    raise exception 'next run is out of range' using errcode = '22023';
  end if;
  update public.workflow_triggers
     set next_run_at = p_next, last_fired_at = case when p_fired then now() else last_fired_at end
   where id = p_trigger and kind = 'schedule' and next_run_at is not distinct from p_expected;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Open tasks past their due date (Asia/Bangkok calendar), only in workspaces that have an enabled task_overdue trigger,
-- and only the last 14 days so an old backlog never floods the queue. Idempotency keys make repeats harmless.
create or replace function public.system_overdue_tasks(p_limit int default 100)
returns table (id uuid, workspace_id uuid, project_id uuid, title text, priority text, due_date date)
language sql stable security definer set search_path = public as $$
  select t.id, t.workspace_id, t.project_id, t.title, t.priority::text, t.due_date
    from public.tasks t
   where t.due_date < (now() at time zone 'Asia/Bangkok')::date
     and t.due_date >= (now() at time zone 'Asia/Bangkok')::date - 14
     and t.status in ('new', 'briefing', 'planning', 'in_progress', 'review', 'waiting_approval')
     and exists (select 1 from public.workflow_triggers g join public.workflows w on w.id = g.workflow_id
                  where g.workspace_id = t.workspace_id and g.kind = 'task_overdue' and g.enabled and w.status = 'active' and w.deleted_at is null)
   order by t.due_date limit least(greatest(p_limit, 1), 500)
$$;

do $$
declare f text;
begin
  foreach f in array array['system_due_schedule_triggers(int)', 'system_advance_schedule_trigger(uuid, timestamptz, timestamptz, boolean)', 'system_overdue_tasks(int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
