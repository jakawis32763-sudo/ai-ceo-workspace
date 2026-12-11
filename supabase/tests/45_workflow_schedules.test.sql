-- Milestone 7: schedule state, compare-and-set advance, overdue task selection, service_role-only access.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000045a1', 'sch-owner@example.test'),
  ('00000000-0000-0000-0000-0000000045a3', 'sch-outsider@example.test');
create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
select public.bootstrap_owner('Sch HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000045a3');
select public.bootstrap_owner('Sch Outsider');
reset role;
create temp table ctx45 (k text primary key, v uuid);
grant all on ctx45 to authenticated, service_role;
-- the real service_role can read tables; the test stub grants nothing, so grant the one read the assertions use
grant select on public.workflow_triggers to service_role;
insert into ctx45 select 'ws', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Sch HQ' and w.code = 'A';

select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
do $$
declare ws uuid := (select v from ctx45 where k = 'ws'); wf uuid; tr uuid; tr2 uuid;
begin
  insert into public.workflows (workspace_id, name) values (ws, 'Nightly') returning id into wf;
  insert into ctx45 values ('wf', wf);
  insert into public.workflow_triggers (workspace_id, workflow_id, kind, config)
    values (ws, wf, 'schedule', '{"schedule":{"cadence":"daily","time":"09:00"}}') returning id into tr;
  insert into ctx45 values ('tr', tr);
  assert (select next_run_at from public.workflow_triggers where id = tr) is null, 'new schedule starts uninitialised';
  begin perform public.system_due_schedule_triggers(5); assert false, 'users cannot call worker functions';
  exception when insufficient_privilege then null; end;
  insert into public.tasks (workspace_id, title, due_date, status) values (ws, 'Late task', (now() at time zone 'Asia/Bangkok')::date - 2, 'in_progress');
  insert into public.tasks (workspace_id, title, due_date, status) values (ws, 'Done late', (now() at time zone 'Asia/Bangkok')::date - 2, 'completed');
  insert into public.tasks (workspace_id, title, due_date, status) values (ws, 'Ancient', (now() at time zone 'Asia/Bangkok')::date - 60, 'new');
  insert into public.tasks (workspace_id, title, due_date, status) values (ws, 'Future', (now() at time zone 'Asia/Bangkok')::date + 3, 'new');
end $$;
reset role;

set role service_role;
do $$
declare tr uuid := (select v from ctx45 where k = 'tr'); wf uuid := (select v from ctx45 where k = 'wf'); ws uuid := (select v from ctx45 where k = 'ws'); n int; ok boolean;
begin
  assert (select count(*) from public.system_due_schedule_triggers(10) where id = tr) = 0, 'inactive workflow is never due';
  assert (select count(*) from public.system_overdue_tasks(10)) = 0, 'no overdue event without a task_overdue trigger';
end $$;
reset role;

-- publish + activate, add a task_overdue trigger
select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
do $$
declare wf uuid := (select v from ctx45 where k = 'wf'); ws uuid := (select v from ctx45 where k = 'ws');
begin
  perform public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[]}'::jsonb, true);
  insert into public.workflow_triggers (workspace_id, workflow_id, kind, config) values (ws, wf, 'task_overdue', '{}');
end $$;
reset role;

set role service_role;
do $$
declare tr uuid := (select v from ctx45 where k = 'tr'); ok boolean; t timestamptz;
begin
  assert (select count(*) from public.system_due_schedule_triggers(10) where id = tr and next_run_at is null) = 1, 'uninitialised trigger of an active workflow is returned';
  t := now() + interval '1 day';
  assert public.system_advance_schedule_trigger(tr, null, t, false), 'first advance (initialise) succeeds';
  assert not public.system_advance_schedule_trigger(tr, null, t + interval '1 day', false), 'second worker with a stale expectation loses';
  assert (select last_fired_at from public.workflow_triggers where id = tr) is null, 'initialising does not mark fired';
  assert (select count(*) from public.system_due_schedule_triggers(10) where id = tr) = 0, 'not due before next_run_at';
end $$;
reset role;
update public.workflow_triggers set next_run_at = now() - interval '5 minutes' where id = (select v from ctx45 where k = 'tr');
set role service_role;
do $$
declare tr uuid := (select v from ctx45 where k = 'tr'); ok boolean;
begin
  assert (select count(*) from public.system_due_schedule_triggers(10) where id = tr) = 1, 'due once next_run_at has passed';
  ok := public.system_advance_schedule_trigger(tr, (select next_run_at from public.workflow_triggers where id = tr), now() + interval '1 day', true);
  assert ok and (select last_fired_at from public.workflow_triggers where id = tr) is not null, 'fired advance records last_fired_at';
  begin perform public.system_advance_schedule_trigger(tr, (select next_run_at from public.workflow_triggers where id = tr), now() - interval '1 day', false); assert false, 'past next run rejected';
  exception when invalid_parameter_value then null; end;
  begin perform public.system_advance_schedule_trigger(tr, null, now() + interval '500 days', false); assert false, 'far future rejected';
  exception when invalid_parameter_value then null; end;
  assert (select array_agg(title order by title) from public.system_overdue_tasks(10)) = array['Late task'], 'only open, recently overdue tasks are returned';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000045a3');
do $$ begin
  begin perform public.system_overdue_tasks(1); assert false, 'outsider cannot call worker functions'; exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
