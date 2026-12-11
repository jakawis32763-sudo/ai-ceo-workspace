-- Milestone 1 behaviour tests: workflow definitions, versions, triggers, executions, steps, isolation, audit.
-- Plain SQL / DO blocks only (no psql meta-commands) so it also runs under PGlite.

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000040f1', 'wf-owner@example.test'),
  ('00000000-0000-0000-0000-0000000040f2', 'wf-editor@example.test'),
  ('00000000-0000-0000-0000-0000000040f3', 'wf-viewer@example.test'),
  ('00000000-0000-0000-0000-0000000040f4', 'wf-outsider@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

-- owner org with workspaces; editor/viewer only in workspace A; outsider has their own org
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f1');
select public.bootstrap_owner('Workflow HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f4');
select public.bootstrap_owner('Outsider Co');
reset role;
insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, '00000000-0000-0000-0000-0000000040f2', 'editor' from public.workspaces w
   join public.organizations o on o.id = w.org_id where o.name = 'Workflow HQ' and w.code = 'A';
insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, '00000000-0000-0000-0000-0000000040f3', 'viewer' from public.workspaces w
   join public.organizations o on o.id = w.org_id where o.name = 'Workflow HQ' and w.code = 'A';

create temp table ctx (k text primary key, v uuid);
grant all on ctx to authenticated;
insert into ctx select 'ws_a', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Workflow HQ' and w.code = 'A';
insert into ctx select 'ws_b', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Workflow HQ' and w.code = 'B';

-- 1. definitions + immutable versions -------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040e0'::uuid) where false;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
declare ws uuid := (select v from ctx where k = 'ws_a'); wf uuid; v1 public.workflow_versions; v2 public.workflow_versions;
begin
  insert into public.workflows (workspace_id, name, max_concurrency) values (ws, 'Daily briefing', 1) returning id into wf;
  insert into ctx values ('wf', wf);
  begin
    perform public.enqueue_workflow_execution(wf, 'manual', 'k0');
    assert false, 'enqueue without a published version must fail';
  exception when check_violation then null; end;

  v1 := public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[]}'::jsonb, true);
  v2 := public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[{"key":"a"}]}'::jsonb);
  assert v1.version = 1 and v2.version = 2, 'versions increment';
  assert (select current_version_id from public.workflows where id = wf) = v2.id, 'current version moves to the latest';
  assert (select status from public.workflows where id = wf) = 'active', 'activated by the first publish';
  assert v1.checksum <> v2.checksum, 'checksums differ';
  begin update public.workflow_versions set definition = '{}'::jsonb where id = v1.id; assert false, 'versions are immutable';
  exception when check_violation or insufficient_privilege then null; end;
  begin delete from public.workflow_versions where id = v1.id; assert false, 'versions cannot be deleted';
  exception when check_violation or insufficient_privilege then null; end;
  begin update public.workflows set current_version_id = (select id from public.workflow_versions where workflow_id = wf and version = 1) where id = wf;
  exception when others then assert false, 'pointing back to an older version of the same workflow is allowed'; end;
  update public.workflows set current_version_id = v2.id where id = wf;

  -- a second workflow cannot point at another workflow's version
  declare other uuid;
  begin
    insert into public.workflows (workspace_id, name) values (ws, 'Other') returning id into other;
    begin update public.workflows set current_version_id = v1.id where id = other; assert false, 'foreign version must fail';
    exception when foreign_key_violation then null; end;
  end;
end $$;
reset role;

-- 2. triggers are workspace-bound ----------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
declare wf uuid := (select v from ctx where k = 'wf'); ws uuid := (select v from ctx where k = 'ws_a');
begin
  insert into public.workflow_triggers (workspace_id, workflow_id, kind, config) values (ws, wf, 'task_created', '{"filter":{"priority":"urgent"}}');
  begin insert into public.workflow_triggers (workspace_id, workflow_id, kind) values (ws, wf, 'run_shell'); assert false, 'unknown kind';
  exception when check_violation then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f1');
do $$
declare wf uuid := (select v from ctx where k = 'wf'); wsb uuid := (select v from ctx where k = 'ws_b');
begin
  begin insert into public.workflow_triggers (workspace_id, workflow_id, kind) values (wsb, wf, 'manual'); assert false, 'trigger in another workspace must fail';
  exception when foreign_key_violation then null; end;
end $$;
reset role;

-- 3. idempotent enqueue, state machine, claim, lease, concurrency --------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
declare wf uuid := (select v from ctx where k = 'wf'); a record; b record; c record; e1 uuid; e2 uuid; got public.workflow_executions;
begin
  select * into a from public.enqueue_workflow_execution(wf, 'manual', 'manual:same', '{"x":1}');
  select * into b from public.enqueue_workflow_execution(wf, 'manual', 'manual:same', '{"x":2}');
  assert a.created and not b.created and a.execution_id = b.execution_id, 'same key returns the original run';
  assert (select count(*) from public.workflow_executions where workflow_id = wf) = 1, 'no duplicate execution';
  assert (select input ->> 'x' from public.workflow_executions where id = a.execution_id) = '1', 'original input kept';
  select * into c from public.enqueue_workflow_execution(wf, 'manual', 'manual:other');
  e1 := a.execution_id; e2 := c.execution_id;
  insert into ctx values ('e1', e1), ('e2', e2);

  begin update public.workflow_executions set status = 'completed' where id = e1; assert false, 'queued -> completed is illegal';
  exception when check_violation then null; end;

  got := public.claim_workflow_execution(e1, 'worker-1', 60);
  assert got.id = e1 and got.status = 'running' and got.attempts = 1 and got.locked_by = 'worker-1', 'claimed';
  assert (public.claim_workflow_execution(e1, 'worker-2', 60)).id is null, 'a running execution with a live lease cannot be claimed again';
  assert (public.claim_workflow_execution(e2, 'worker-2', 60)).id is null, 'concurrency limit 1 holds';

  -- crash recovery: lease expires, another worker takes over
  update public.workflow_executions set lease_until = now() - interval '1 second' where id = e1;
  got := public.claim_workflow_execution(e1, 'worker-2', 60);
  assert got.id = e1 and got.locked_by = 'worker-2' and got.attempts = 2, 'expired lease is recovered';

  -- back-off: queued with run_after in the future is not claimable
  update public.workflow_executions set status = 'queued', locked_by = null, lease_until = null,
         run_after = now() + interval '1 hour' where id = e1;
  assert (public.claim_workflow_execution(e1, 'worker-3', 60)).id is null, 'run_after is respected';
  update public.workflow_executions set run_after = now() where id = e1;
  assert (public.claim_workflow_execution(e1, 'worker-3', 60)).status = 'running', 'claimable once back-off elapsed';

  -- finish; terminal states are final and input/identity are immutable
  update public.workflow_executions set status = 'completed', output = '{"ok":true}' where id = e1;
  assert (select finished_at is not null and locked_by is null from public.workflow_executions where id = e1), 'finish clears lease';
  begin update public.workflow_executions set status = 'running' where id = e1; assert false, 'completed is final';
  exception when check_violation then null; end;
  begin update public.workflow_executions set input = '{"x":9}' where id = e2; assert false, 'input is immutable';
  exception when check_violation then null; end;
  begin update public.workflow_executions set idempotency_key = 'hijack' where id = e2; assert false, 'key is immutable';
  exception when check_violation then null; end;
  -- with e1 finished, e2 may run
  assert (public.claim_workflow_execution(e2, 'worker-4', 60)).status = 'running', 'next execution runs after the first finished';
end $$;
reset role;

-- 4. only ACTIVE workflows accept executions --------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
declare wf uuid := (select v from ctx where k = 'wf');
begin
  update public.workflows set status = 'disabled' where id = wf;
  begin perform public.enqueue_workflow_execution(wf, 'manual', 'while-disabled'); assert false, 'disabled workflow must not run';
  exception when check_violation then null; end;
  update public.workflows set status = 'active' where id = wf;
  update public.workflows set deleted_at = now() where id = wf;
  begin perform public.enqueue_workflow_execution(wf, 'manual', 'while-deleted'); assert false, 'deleted workflow must not run';
  exception when sqlstate 'P0002' then null; end;
  update public.workflows set deleted_at = null where id = wf;
end $$;
reset role;

-- 5. step runs: one per (execution, key), terminal steps frozen ------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
declare ws uuid := (select v from ctx where k = 'ws_a'); e2 uuid := (select v from ctx where k = 'e2'); s uuid;
begin
  insert into public.workflow_step_runs (workspace_id, execution_id, step_key, position, action) values (ws, e2, 'one', 0, 'log') returning id into s;
  begin insert into public.workflow_step_runs (workspace_id, execution_id, step_key, position, action) values (ws, e2, 'one', 0, 'log');
    assert false, 'duplicate step must fail';
  exception when unique_violation then null; end;
  update public.workflow_step_runs set status = 'retry_wait', error = 'boom', next_attempt_at = now() where id = s;
  update public.workflow_step_runs set status = 'running', attempt = 2 where id = s;
  update public.workflow_step_runs set status = 'succeeded', output = '{"a":1}' where id = s;
  begin update public.workflow_step_runs set status = 'running' where id = s; assert false, 'succeeded step is final';
  exception when check_violation then null; end;
  begin update public.workflow_step_runs set action = 'create_task' where id = s; assert false, 'identity immutable';
  exception when check_violation then null; end;
  begin insert into public.workflow_step_runs (workspace_id, execution_id, step_key, position, action) values ((select v from ctx where k = 'ws_b'), e2, 'bad', 1, 'log');
    assert false, 'step in another workspace must fail';
  exception when foreign_key_violation or insufficient_privilege then null; end;
end $$;
reset role;

-- 6. roles and cross-workspace isolation ---------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f3');   -- viewer
do $$
declare wf uuid := (select v from ctx where k = 'wf');
begin
  assert (select count(*) from public.workflows) = 2, 'viewer can read workflows';
  assert (select count(*) from public.workflow_executions) = 2, 'viewer can read executions';
  begin perform public.enqueue_workflow_execution(wf, 'manual', 'viewer-run'); assert false, 'viewer cannot run';
  exception when insufficient_privilege then null; end;
  begin perform public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[]}'::jsonb); assert false, 'viewer cannot publish';
  exception when insufficient_privilege or sqlstate 'P0002' then null; end;   -- FOR UPDATE hides rows the viewer cannot update
  begin insert into public.workflows (workspace_id, name) values ((select v from ctx where k = 'ws_a'), 'viewer wf'); assert false, 'viewer cannot create';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');   -- editor: member of A only
do $$
begin
  begin insert into public.workflows (workspace_id, name) values ((select v from ctx where k = 'ws_b'), 'sneaky'); assert false, 'editor cannot write to workspace B';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f4');   -- outsider with their own org
do $$
declare wf uuid := (select v from ctx where k = 'wf');
begin
  assert (select count(*) from public.workflows) = 0, 'outsider sees no workflows';
  assert (select count(*) from public.workflow_versions) = 0, 'outsider sees no versions';
  assert (select count(*) from public.workflow_executions) = 0, 'outsider sees no executions';
  assert (select count(*) from public.workflow_step_runs) = 0, 'outsider sees no steps';
  begin perform public.enqueue_workflow_execution(wf, 'manual', 'outsider'); assert false, 'outsider cannot run';
  exception when sqlstate 'P0002' then null; end;
  begin perform public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[]}'::jsonb); assert false, 'outsider cannot publish';
  exception when sqlstate 'P0002' then null; end;
  assert (public.claim_workflow_execution((select v from ctx where k = 'e2'), 'x', 60)).id is null, 'outsider cannot claim';
end $$;
reset role;

-- 7. audit trail ----------------------------------------------------------------------------------------------
do $$
declare ws uuid := (select v from ctx where k = 'ws_a'); e1 uuid := (select v from ctx where k = 'e1');
begin
  assert exists (select 1 from public.activity_log where entity = 'workflows' and action = 'insert' and workspace_id = ws), 'workflow creation audited';
  assert (select count(*) from public.activity_log where entity = 'workflow_versions' and action = 'insert') = 2, 'both versions audited';
  assert exists (select 1 from public.activity_log where entity = 'workflow_triggers' and action = 'insert'), 'trigger audited';
  assert exists (select 1 from public.activity_log where entity = 'workflow_executions' and entity_id = e1 and action = 'enqueued'), 'enqueue audited';
  assert exists (select 1 from public.activity_log where entity = 'workflow_executions' and entity_id = e1 and action = 'completed'
                   and details ->> 'from' = 'running'), 'completion audited with previous state';
  -- worker heartbeats (lease updates, same status) do not flood the log; only status changes are recorded
  assert (select count(*) from public.activity_log where entity = 'workflow_executions' and entity_id = e1) = 5,
         'enqueued, running, queued, running, completed (lease recovery keeps the same status, so it is not logged)';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040f2');
do $$
begin
  begin insert into public.activity_log (entity, action) values ('workflows', 'forged'); assert false, 'users cannot write the audit log';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
