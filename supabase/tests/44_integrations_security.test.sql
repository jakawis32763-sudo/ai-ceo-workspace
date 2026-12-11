-- Milestone 6 behaviour tests: endpoints (admin-only, one-way revoke), delivery log, rate limiter, service_role-only functions.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000044a1', 'int-owner@example.test'),
  ('00000000-0000-0000-0000-0000000044a2', 'int-viewer@example.test'),
  ('00000000-0000-0000-0000-0000000044a3', 'int-outsider@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000044a1');
select public.bootstrap_owner('Int HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000044a3');
select public.bootstrap_owner('Int Outsider');
reset role;
insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, '00000000-0000-0000-0000-0000000044a2', 'viewer' from public.workspaces w
   join public.organizations o on o.id = w.org_id where o.name = 'Int HQ' and w.code = 'A';
create temp table ctx44 (k text primary key, v uuid);
grant all on ctx44 to authenticated, service_role;
insert into ctx44 select 'ws', w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Int HQ' and w.code = 'A';

-- 1. owner creates a workflow + endpoint ---------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000044a1');
do $$
declare ws uuid := (select v from ctx44 where k = 'ws'); wf uuid; ep uuid; ver int;
begin
  insert into public.workflows (workspace_id, name) values (ws, 'Inbound') returning id into wf;
  perform public.publish_workflow_version(wf, '{"schemaVersion":1,"steps":[]}'::jsonb, true);
  insert into ctx44 values ('wf', wf);
  insert into public.integration_endpoints (workspace_id, workflow_id, name) values (ws, wf, 'Booking') returning id into ep;
  insert into ctx44 values ('ep', ep);
  assert (select secret_version from public.integration_endpoints where id = ep) = 1, 'starts at secret version 1';
  ver := public.integration_endpoint_reveal(ep);
  assert ver = 1, 'reveal returns the version only';
  assert exists (select 1 from public.activity_log where action = 'reveal_secret' and entity_id = ep), 'reveal is audited';
  assert exists (select 1 from public.activity_log where entity = 'integration_endpoints' and entity_id = ep and action = 'insert'), 'creation is audited';
  begin insert into public.integration_endpoints (workspace_id, workflow_id, name)
    select w.id, wf, 'cross' from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Int HQ' and w.code <> 'A' limit 1;
    assert false, 'workflow of another workspace is refused';
  exception when foreign_key_violation or insufficient_privilege then null; end;
  update public.integration_endpoints set secret_version = 2 where id = ep;
  begin update public.integration_endpoints set secret_version = 1 where id = ep; assert false, 'version cannot go down';
  exception when check_violation then null; end;
  begin update public.integration_endpoints set workflow_id = gen_random_uuid() where id = ep; assert false, 'target is immutable';
  exception when check_violation or foreign_key_violation then null; end;
  begin delete from public.integration_endpoints where id = ep; assert false, 'no delete';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 2. viewer and outsider ------------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000044a2');
do $$
declare ep uuid := (select v from ctx44 where k = 'ep'); ws uuid := (select v from ctx44 where k = 'ws');
begin
  assert (select count(*) from public.integration_endpoints) = 0, 'viewer cannot see endpoints';
  begin perform public.integration_endpoint_reveal(ep); assert false, 'viewer cannot reveal';
  exception when insufficient_privilege then null; end;
  begin insert into public.integration_endpoints (workspace_id, workflow_id, name) values (ws, (select v from ctx44 where k = 'wf'), 'x'); assert false, 'viewer cannot create';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000044a3');
do $$
declare ep uuid := (select v from ctx44 where k = 'ep');
begin
  assert (select count(*) from public.integration_endpoints) = 0, 'outsider cannot see endpoints';
  begin perform public.integration_endpoint_reveal(ep); assert false, 'outsider cannot reveal';
  exception when insufficient_privilege then null; end;
  begin perform public.system_rate_limit_hit('x', 1, 60); assert false, 'users cannot call system functions';
  exception when insufficient_privilege then null; end;
  begin perform public.system_get_endpoint(ep); assert false, 'users cannot call system functions';
  exception when insufficient_privilege then null; end;
  begin perform * from public.rate_limit_buckets; assert false, 'users cannot read rate buckets';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 3. service_role: lookup, delivery log, rate limit, enqueue idempotency, purge ----------------------------------
set role service_role;
do $$
declare ep uuid := (select v from ctx44 where k = 'ep'); wf uuid := (select v from ctx44 where k = 'wf'); r record; a record; b record; n int;
begin
  select * into r from public.system_get_endpoint(ep);
  assert r.status = 'active' and r.secret_version = 2 and r.workflow_active, 'lookup reports status, version, workflow state';
  assert (select count(*) from public.system_get_endpoint(gen_random_uuid())) = 0, 'unknown endpoint returns nothing';

  perform public.system_record_delivery(ep, 'accepted', 'evt-1', 'ok', 20, null);
  begin perform public.system_record_delivery(ep, 'bogus', 'evt-1', null, 1, null); assert false, 'outcome is constrained';
  exception when check_violation then null; end;

  for n in 1..3 loop select * into a from public.system_rate_limit_hit('t:1', 3, 3600); assert a.allowed, 'within limit'; end loop;
  select * into a from public.system_rate_limit_hit('t:1', 3, 3600);
  assert not a.allowed and a.remaining = 0 and a.retry_after_seconds > 0, 'fourth call is refused with a retry time';
  select * into b from public.system_rate_limit_hit('t:2', 3, 3600);
  assert b.allowed and b.remaining = 2, 'buckets are independent';
  begin perform public.system_rate_limit_hit('t', 0, 60); assert false, 'invalid limit rejected';
  exception when invalid_parameter_value then null; end;

  select * into a from public.system_enqueue_workflow_execution(wf, 'webhook', 'webhook:evt-1', '{"k":1}'::jsonb);
  select * into b from public.system_enqueue_workflow_execution(wf, 'webhook', 'webhook:evt-1', '{"k":2}'::jsonb);
  assert a.created and not b.created and a.execution_id = b.execution_id, 'same event id never queues twice';
  assert (select count(*) from public.system_due_workflow_executions(10)) >= 1, 'queued execution is due';
  assert (select count(*) from public.system_claim_workflow_execution(a.execution_id, 'w1', 60) c where c.id is not null) = 1, 'system claim works without a user';
end $$;
reset role;

-- 4. owner sees the log; revoke is one-way and the lookup reflects it -------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000044a1');
do $$
declare ep uuid := (select v from ctx44 where k = 'ep');
begin
  assert (select count(*) from public.webhook_deliveries where endpoint_id = ep) = 1, 'admin reads the delivery log';
  update public.integration_endpoints set status = 'revoked' where id = ep;
  assert (select revoked_at from public.integration_endpoints where id = ep) is not null, 'revocation time recorded';
  begin update public.integration_endpoints set status = 'active' where id = ep; assert false, 'revoked stays revoked';
  exception when check_violation then null; end;
  begin perform public.integration_endpoint_reveal(ep); assert false, 'no secret for revoked endpoint';
  exception when check_violation then null; end;
  begin insert into public.webhook_deliveries (endpoint_id, workspace_id, outcome) values (ep, (select v from ctx44 where k = 'ws'), 'accepted'); assert false, 'users cannot write the log';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role service_role;
do $$
declare ep uuid := (select v from ctx44 where k = 'ep'); d bigint; b bigint;
begin
  assert (select status from public.system_get_endpoint(ep)) = 'revoked', 'lookup shows revoked';
  select deliveries, buckets into d, b from public.system_purge_operational_data(30);
  assert d = 0, 'recent deliveries are kept';
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
