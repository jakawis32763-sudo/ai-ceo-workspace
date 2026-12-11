-- Milestone 3 behaviour tests: agent runs (isolation, state machine, idempotency, audit) and agent configuration limits.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000042b1', 'agent-owner@example.test'),
  ('00000000-0000-0000-0000-0000000042b2', 'agent-viewer@example.test'),
  ('00000000-0000-0000-0000-0000000042b3', 'agent-outsider@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
select public.bootstrap_owner('Agent HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b3');
select public.bootstrap_owner('Agent Outsider');
reset role;
insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, '00000000-0000-0000-0000-0000000042b2', 'viewer' from public.workspaces w
   join public.organizations o on o.id = w.org_id where o.name = 'Agent HQ' and w.code = 'A';
create temp table ctx42 (k text primary key, v uuid);
grant all on ctx42 to authenticated;
insert into ctx42 select 'org', o.id from public.organizations o where o.name = 'Agent HQ';
insert into ctx42 select 'ws_a', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Agent HQ' and w.code = 'A';
insert into ctx42 select 'ws_b', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Agent HQ' and w.code = 'B';

-- 1. owner records runs; state machine -----------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
do $$
declare r uuid; st text;
begin
  insert into public.agent_runs (org_id, workspace_id, agent_key, source, instruction, idempotency_key, status)
  values ((select v from ctx42 where k = 'org'), (select v from ctx42 where k = 'ws_a'), 'content_writer', 'manual', 'draft a caption', 'idem-1', 'running') returning id into r;
  insert into ctx42 values ('run', r);

  begin
    insert into public.agent_runs (org_id, workspace_id, agent_key, source, instruction, idempotency_key)
    values ((select v from ctx42 where k = 'org'), (select v from ctx42 where k = 'ws_a'), 'content_writer', 'manual', 'again', 'idem-1');
    assert false, 'same idempotency key must be rejected';
  exception when unique_violation then null; end;

  begin
    insert into public.agent_runs (org_id, workspace_id, agent_key, source, instruction, status)
    values ((select v from ctx42 where k = 'org'), (select v from ctx42 where k = 'ws_a'), 'content_writer', 'cron', 'x', 'running');
    assert false, 'unknown source must be rejected';
  exception when check_violation then null; end;

  begin update public.agent_runs set instruction = 'changed' where id = r; assert false, 'instruction is immutable';
  exception when check_violation then null; end;
  begin update public.agent_runs set workspace_id = (select v from ctx42 where k = 'ws_b') where id = r; assert false, 'workspace is immutable';
  exception when check_violation or foreign_key_violation then null; end;

  update public.agent_runs set status = 'awaiting_approval', result = 'draft' where id = r;
  begin update public.agent_runs set status = 'running' where id = r; assert false, 'awaiting run cannot go back to running';
  exception when check_violation then null; end;
  update public.agent_runs set status = 'succeeded' where id = r;
  assert (select finished_at from public.agent_runs where id = r) is not null, 'finished_at set on completion';
  begin update public.agent_runs set status = 'failed' where id = r; assert false, 'finished run is frozen';
  exception when check_violation then null; end;
  begin update public.agent_runs set result = 'tamper' where id = r; assert false, 'finished run result is frozen';
  exception when check_violation then null; end;
  begin delete from public.agent_runs where id = r; assert false, 'runs cannot be deleted';
  exception when insufficient_privilege then null; end;
  select status into st from public.agent_runs where id = r;
  assert st = 'succeeded', 'run stayed succeeded';
end $$;

-- 2. isolation ------------------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b2');
do $$
begin
  assert (select count(*) from public.agent_runs) = 1, 'a workspace viewer can read runs of that workspace';
  begin
    insert into public.agent_runs (org_id, workspace_id, agent_key, source, instruction)
    values ((select v from ctx42 where k = 'org'), (select v from ctx42 where k = 'ws_a'), 'content_writer', 'manual', 'viewer run');
    assert false, 'viewers cannot create runs';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b3');
do $$
begin
  assert (select count(*) from public.agent_runs) = 0, 'another organisation sees nothing';
  begin
    insert into public.agent_runs (org_id, workspace_id, agent_key, source, instruction)
    values ((select v from ctx42 where k = 'org'), (select v from ctx42 where k = 'ws_a'), 'content_writer', 'manual', 'intruder');
    assert false, 'outsiders cannot create runs in someone else''s workspace';
  exception when insufficient_privilege then null; end;
end $$;

-- 3. audit -------------------------------------------------------------------------------------------------
reset role;
do $$
begin
  assert (select count(*) from public.activity_log where entity = 'agent_runs' and entity_id = (select v from ctx42 where k = 'run')) = 3,
    'start + awaiting_approval + succeeded are logged';
  assert not exists (select 1 from public.activity_log where entity = 'agent_runs' and details::text like '%draft%'), 'prompt/result text is not copied into the audit log';
end $$;

-- 4. configuration limits --------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
do $$
declare o uuid := (select v from ctx42 where k = 'org');
begin
  insert into public.agent_settings (org_id, agent_key, enabled, autonomy, model_tier, tools, max_runs_per_day, max_output_tokens, require_approval)
  values (o, 'content_writer', true, 3, 'light', array['workspace.tasks'], 10, 1200, true);
  begin update public.agent_settings set model_tier = 'huge' where org_id = o and agent_key = 'content_writer'; assert false, 'bad tier';
  exception when check_violation then null; end;
  begin update public.agent_settings set max_output_tokens = 999999 where org_id = o and agent_key = 'content_writer'; assert false, 'token cap bounded';
  exception when check_violation then null; end;
  begin update public.agent_settings set max_runs_per_day = 0 where org_id = o and agent_key = 'content_writer'; assert false, 'run cap bounded';
  exception when check_violation then null; end;
  begin update public.agent_settings set instructions_extra = repeat('x', 1501) where org_id = o and agent_key = 'content_writer'; assert false, 'instructions bounded';
  exception when check_violation then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b2');
update public.agent_settings set tools = array['workspace.memory'] where agent_key = 'content_writer';
reset role;
do $$
begin
  assert (select tools from public.agent_settings where agent_key = 'content_writer') = array['workspace.tasks'], 'a workspace viewer cannot change agent configuration';
end $$;

\echo 'ALL DATABASE TESTS PASSED'
