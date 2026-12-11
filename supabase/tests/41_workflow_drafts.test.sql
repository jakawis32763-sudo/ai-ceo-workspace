-- Milestone 2 behaviour tests: drafts (revision check, isolation) and version switching. Plain SQL (PGlite compatible).
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000041a1', 'draft-owner@example.test'),
  ('00000000-0000-0000-0000-0000000041a2', 'draft-viewer@example.test'),
  ('00000000-0000-0000-0000-0000000041a3', 'draft-outsider@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000041a1');
select public.bootstrap_owner('Draft HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000041a3');
select public.bootstrap_owner('Draft Outsider');
reset role;
insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, '00000000-0000-0000-0000-0000000041a2', 'viewer' from public.workspaces w
   join public.organizations o on o.id = w.org_id where o.name = 'Draft HQ' and w.code = 'A';
create temp table ctx41 (k text primary key, v uuid);
grant all on ctx41 to authenticated;
insert into ctx41 select 'ws_a', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Draft HQ' and w.code = 'A';

-- 1. revision-checked saves ----------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000041a1');
do $$
declare wf uuid; r int;
begin
  insert into public.workflows (workspace_id, name) values ((select v from ctx41 where k = 'ws_a'), 'Builder flow') returning id into wf;
  insert into ctx41 values ('wf', wf);
  r := public.save_workflow_draft(wf, '{"version":1,"nodes":[]}', 0);
  assert r = 1, 'first save creates revision 1';
  begin perform public.save_workflow_draft(wf, '{"version":1}', 0); assert false, 'creating twice must conflict';
  exception when serialization_failure then null; end;
  r := public.save_workflow_draft(wf, '{"version":1,"nodes":[1]}', 1);
  assert r = 2, 'second save is revision 2';
  begin perform public.save_workflow_draft(wf, '{"version":1,"nodes":[2]}', 1); assert false, 'stale revision must conflict';
  exception when serialization_failure then null; end;
  assert (select graph -> 'nodes' ->> 0 from public.workflow_drafts where workflow_id = wf) = '1', 'stale save did not overwrite';
  begin perform public.save_workflow_draft(wf, '[]', 2); assert false, 'graph must be an object';
  exception when check_violation then null; end;
end $$;
reset role;

-- 2. who can read / write ------------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000041a2');   -- viewer
do $$
declare wf uuid := (select v from ctx41 where k = 'wf');
begin
  assert (select count(*) from public.workflow_drafts) = 1, 'viewer can read the draft';
  begin perform public.save_workflow_draft(wf, '{"version":1}', 2); assert false, 'viewer cannot save';
  exception when insufficient_privilege or sqlstate 'P0002' or serialization_failure then null; end;
  update public.workflow_drafts set graph = '{"x":1}';
  assert (select graph ->> 'x' from public.workflow_drafts) is null, 'viewer direct update changed nothing';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000041a3');   -- outsider
do $$
declare wf uuid := (select v from ctx41 where k = 'wf');
begin
  assert (select count(*) from public.workflow_drafts) = 0, 'outsider sees no drafts';
  begin perform public.save_workflow_draft(wf, '{"version":1}', 2); assert false, 'outsider cannot save';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

-- 3. version switching + drafts are not audit noise -----------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000041a1');
do $$
declare wf uuid := (select v from ctx41 where k = 'wf'); v1 public.workflow_versions; v2 public.workflow_versions;
begin
  v1 := public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[{"key":"a"}]}', true);
  v2 := public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[{"key":"b"}]}');
  update public.workflows set current_version_id = v1.id where id = wf;                      -- roll back
  assert (select current_version_id from public.workflows where id = wf) = v1.id, 'rolled back to version 1';
  assert (select count(*) from public.workflow_versions where workflow_id = wf) = 2, 'no version was lost';
  assert exists (select 1 from public.activity_log where entity = 'workflows' and entity_id = wf and action = 'update'
                   and details ? 'current_version_id'), 'the switch is audited';
  assert not exists (select 1 from public.activity_log where entity = 'workflow_drafts'), 'draft autosaves are not audited';
  perform public.save_workflow_draft(wf, '{"version":1,"nodes":[3]}', 2, v2.id);
  assert (select base_version_id from public.workflow_drafts where workflow_id = wf) = v2.id, 'base version recorded';
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
