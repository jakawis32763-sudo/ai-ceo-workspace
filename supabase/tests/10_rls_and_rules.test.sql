-- Database behaviour tests: workspace isolation, RLS, ledger rules, audit.
-- Run with scripts/test-db.sh. Any failed assert aborts with a non-zero exit.
\set ON_ERROR_STOP on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'stranger@example.test'),
  ('00000000-0000-0000-0000-0000000000c3', 'assistant@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

-- 1. profile trigger ----------------------------------------------------------
do $$ begin
  assert (select count(*) from public.profiles) = 3, 'profiles auto-created';
end $$;

-- 2. owner bootstrap ------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.bootstrap_owner('Jah HQ') as org \gset
do $$
declare n int;
begin
  assert (select count(*) from public.workspaces) = 7, 'seven workspaces';
  assert (select string_agg(code, '' order by code) from public.workspaces) = 'ABCDEFG', 'codes A-G';
  assert (select string_agg(w.code, '' order by w.code) from public.brands b join public.workspaces w on w.id = b.workspace_id
           where b.name in ('Fairy Nails & Spa', 'Kwanjai Farm', 'Baan Suksamran Phetchaburi')) = 'BCE', 'one workspace per business';
  assert (select count(*) from public.brands) = 9, 'nine initial brands';
  assert not exists (select 1 from public.brands where name ilike '%fairy cafe%'), 'Fairy Cafe excluded';
  assert (select status from public.brands where name = 'The Trust Home') = 'active', 'Trust Home confirmed active';
  assert (select count(*) from public.brands b join public.workspaces w on w.id = b.workspace_id where w.code = 'D' and b.name like '%Phetchaburi%') = 2, 'stucco brands in company workspace';
  assert (select amount from public.recurring_items where is_provisional) = 10000, 'provisional 10k income';
  assert (select tax_id from public.workspaces where code = 'D') is null, 'no invented tax id';
  assert (select count(*) from public.ledger_entries) = 0, 'no fabricated ledger rows';
end $$;
select public.bootstrap_owner('again') = :'org' as idempotent \gset
\if :idempotent
\else
  \echo 'FAIL: bootstrap not idempotent'
  select 1/0;
\endif

-- 3. ledger rules -----------------------------------------------------------------
do $$
declare ws uuid; e uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.ledger_entries (workspace_id, entry_type, description, gross_amount, vat_amount, wht_amount)
    values (ws, 'income', 'test income', 10000, 700, 300) returning id into e;
  assert (select net_amount from public.ledger_entries where id = e) = 10400, 'net = gross + vat - wht';
  begin
    insert into public.ledger_entries (workspace_id, entry_type, status, description, gross_amount)
      values (ws, 'income', 'settled', 'missing settled date', 100);
    assert false, 'settled without date must fail';
  exception when check_violation then null;
  end;
  begin
    insert into public.ledger_entries (workspace_id, entry_type, description, gross_amount)
      values (ws, 'expense', 'negative', -5);
    assert false, 'negative amount must fail';
  exception when check_violation then null;
  end;
end $$;

-- 4. cross-workspace references are impossible ---------------------------------
do $$
declare ws_a uuid; ws_d uuid; c uuid;
begin
  select id into ws_a from public.workspaces where code = 'A';
  select id into ws_d from public.workspaces where code = 'D';
  insert into public.clients (workspace_id, name) values (ws_d, 'Company client') returning id into c;
  begin
    insert into public.brands (workspace_id, client_id, name) values (ws_a, c, 'Leaky brand');
    assert false, 'brand in A pointing to client in D must fail';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.ledger_entries (workspace_id, entry_type, description, gross_amount, client_id)
      values (ws_a, 'income', 'cross ws', 1, c);
    assert false, 'ledger in A pointing to client in D must fail';
  exception when foreign_key_violation then null;
  end;
end $$;

-- 5. audit log is written and append-only ----------------------------------------
do $$
declare n int;
begin
  assert (select count(*) from public.activity_log where entity = 'clients' and action = 'insert') >= 1, 'audit insert row';
  begin
    update public.activity_log set summary = 'tampered';
    get diagnostics n = row_count;
    assert n = 0, 'audit rows cannot be updated';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.activity_log;
    get diagnostics n = row_count;
    assert n = 0, 'audit rows cannot be deleted';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

-- 6. a stranger sees nothing and cannot write ----------------------------------
select id as ws_a from public.workspaces where code = 'A' \gset
select set_config('t.ws_a', :'ws_a', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert (select count(*) from public.workspaces) = 0, 'stranger sees no workspaces';
  assert (select count(*) from public.brands) = 0, 'stranger sees no brands';
  assert (select count(*) from public.ledger_entries) = 0, 'stranger sees no ledger';
end $$;
do $$
begin
  insert into public.clients (workspace_id, name) values (current_setting('t.ws_a')::uuid, 'intruder');
  assert false, 'stranger insert must fail';
exception when insufficient_privilege then null;
  when undefined_object then null;
end $$;
reset role;

-- 7. an assistant with editor access to workspace A only --------------------------
insert into public.org_members (org_id, user_id, role) values (:'org', '00000000-0000-0000-0000-0000000000c3', 'editor');
insert into public.workspace_members (workspace_id, user_id, role) values (:'ws_a', '00000000-0000-0000-0000-0000000000c3', 'editor');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
do $$
declare n int;
begin
  assert (select count(*) from public.workspaces) = 1, 'assistant sees only workspace A';
  assert not exists (select 1 from public.workspaces where kind = 'village_admin'), 'village workspace hidden';
  assert not exists (select 1 from public.recurring_items), 'village income hidden';
  insert into public.clients (workspace_id, name) select id, 'Assistant client' from public.workspaces;
  delete from public.clients where name = 'Assistant client';
  get diagnostics n = row_count;
  assert n = 0, 'editor cannot hard-delete';
  update public.workspaces set tax_id = '123';
  get diagnostics n = row_count;
  assert n = 0, 'editor cannot change workspace legal details';
end $$;
do $$
begin
  perform public.load_demo_data((select org_id from public.workspaces limit 1));
  assert false, 'non-owner cannot load demo data';
exception when insufficient_privilege then null;
end $$;
reset role;

-- 8. demo data is labelled and fully removable ------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.load_demo_data(:'org');
do $$ begin
  assert (select demo_mode from public.organizations) , 'demo mode on';
  assert (select count(*) from public.clients where is_demo) = 2, 'demo clients';
  assert not exists (select 1 from public.clients where is_demo and name not like '[DEMO]%'), 'demo rows labelled';
end $$;
select public.clear_demo_data(:'org');
do $$ begin
  assert not (select demo_mode from public.organizations), 'demo mode off';
  assert (select count(*) from public.clients where is_demo) + (select count(*) from public.ledger_entries where is_demo)
       + (select count(*) from public.tasks where is_demo) = 0, 'demo rows removed';
  assert (select count(*) from public.clients where not is_demo) = 2, 'real rows kept';
end $$;
reset role;


-- 9. calendar events -----------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare ws uuid; e uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.events (workspace_id, title, kind, starts_at, ends_at)
    values (ws, 'Client meeting', 'meeting', '2026-12-10 10:00+07', '2026-12-10 11:00+07') returning id into e;
  assert (select count(*) from public.activity_log where entity = 'events' and action = 'insert') = 1, 'event audited';
  begin
    insert into public.events (workspace_id, title, starts_at, ends_at) values (ws, 'bad', '2026-12-10 10:00+07', '2026-12-10 09:00+07');
    assert false, 'end before start must fail';
  exception when check_violation then null;
  end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin assert (select count(*) from public.events) = 0, 'stranger sees no events'; end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
