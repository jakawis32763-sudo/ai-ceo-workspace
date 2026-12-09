-- Budget control and approval revisions. Runs after 20_agents (reuses its owner d4, editor e5, stranger b2).
\set ON_ERROR_STOP on

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

select o.id as org from public.organizations o join public.org_members m on m.org_id = o.id
  where m.user_id = '00000000-0000-0000-0000-0000000000d4' and m.role = 'owner' limit 1 \gset
select id as ws_a from public.workspaces where org_id = :'org' and code = 'A' \gset
select id as ws_f from public.workspaces where org_id = :'org' and code = 'F' \gset

select set_config('t.ws_f', :'ws_f', false) \gset

-- 1. only the owner can set the budget; defaults match the plan; nobody can delete it ------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare n int;
begin
  begin
    insert into public.ai_budget_settings (org_id) values ((select id from public.organizations limit 1));
    assert false, 'editor must not create budget settings';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
insert into public.ai_budget_settings (org_id) values (:'org');
do $$
declare r public.ai_budget_settings; n int;
begin
  select * into r from public.ai_budget_settings;
  assert r.monthly_budget_thb = 250 and r.reserve_thb = 50 and r.general_budget_thb = 150 and r.advanced_budget_thb = 100, 'defaults 250/50/150/100';
  begin
    update public.ai_budget_settings set general_budget_thb = 200, advanced_budget_thb = 100;
    assert false, 'allowances above the monthly budget must fail';
  exception when check_violation then null;
  end;
end $$;
update public.ai_budget_settings set daily_budget_thb = 20;
do $$ begin
  begin
    delete from public.ai_budget_settings;
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.ai_budget_settings) = 1, 'budget cannot be deleted';
  assert (select daily_budget_thb from public.ai_budget_settings) = 20, 'owner can edit';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare n int;
begin
  assert (select count(*) from public.ai_budget_settings) = 1, 'members can read the budget';
  update public.ai_budget_settings set monthly_budget_thb = 9999;
  get diagnostics n = row_count;
  assert n = 0, 'editor cannot raise the budget';
end $$;
reset role;

-- 2. usage ledger: written only through record_ai_usage, append-only, isolated -----------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare id1 bigint; n int;
begin
  begin
    insert into public.ai_usage (org_id, tier, model, cost_thb) values ((select id from public.organizations limit 1), 'light', 'm', 0);
    assert false, 'direct insert into ai_usage must fail';
  exception when insufficient_privilege then null;
  end;
  id1 := public.record_ai_usage((select org_id from public.workspaces where code = 'A' limit 1), (select id from public.workspaces where code = 'A' limit 1),
          'copywriter_th', 'light', 'claude-haiku-5-5', 1200, 300, 0.0099, true, 'hash1', null);
  assert id1 is not null, 'editor can record usage in own workspace';
  assert (select count(*) from public.ai_usage) = 1, 'usage row stored';
  begin
    perform public.record_ai_usage((select org_id from public.workspaces where code = 'A' limit 1), current_setting('t.ws_f')::uuid,
            'x', 'light', 'm', 1, 1, 0, true, 'h2', null);
    assert false, 'editor must not record usage against workspace F';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ai_usage set cost_thb = 0;
    assert false, 'usage cannot be edited';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$
begin
  begin
    delete from public.ai_usage;
    assert false, 'usage cannot be deleted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert (select count(*) from public.ai_usage) = 0, 'stranger sees no usage';
  assert (select count(*) from public.ai_budget_settings) = 0, 'stranger sees no budget';
  begin
    perform public.record_ai_usage((select id from public.organizations where id = (select org_id from public.workspaces where code = 'A' limit 1)), null, 'x', 'light', 'm', 1, 1, 0, true, 'h3', null);
  exception when others then null;
  end;
  assert (select count(*) from public.ai_usage) = 0, 'stranger cannot write usage';
end $$;
reset role;

-- 3. approvals: request a revision, history kept, decision still final ------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
insert into public.approval_requests (workspace_id, kind, title, summary, requested_by_agent) values (:'ws_a', 'publish_post', 'Post v1', 'draft one', 'copywriter_th');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
do $$
declare v1 uuid; v2 uuid; n int;
begin
  select id into v1 from public.approval_requests where title = 'Post v1';
  update public.approval_requests set status = 'revision_requested', decision_note = 'shorter please' where id = v1;
  assert (select status::text from public.approval_requests where id = v1) = 'revision_requested', 'revision requested';
  assert (select decided_at from public.approval_requests where id = v1) is not null, 'decision time recorded';
  begin
    update public.approval_requests set status = 'approved' where id = v1;
    assert false, 'a decided request is final';
  exception when check_violation then null;
  end;
  begin
    update public.approval_requests set title = 'edited' where id = v1;
    assert false, 'content stays immutable';
  exception when check_violation then null;
  end;
  insert into public.approval_requests (workspace_id, kind, title, summary, requested_by_agent, revision_of, revision_no)
    values ((select workspace_id from public.approval_requests where id = v1), 'publish_post', 'Post v2', 'draft two', 'copywriter_th', v1, 2) returning id into v2;
  assert (select revision_of from public.approval_requests where id = v2) = v1, 'revision links to the original';
  assert (select count(*) from public.approval_requests where title in ('Post v1', 'Post v2')) = 2, 'history of both versions kept';
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
