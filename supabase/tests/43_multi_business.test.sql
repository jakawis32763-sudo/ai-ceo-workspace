-- Milestone 4 behaviour tests: business identity, profile, memberships, isolation between businesses.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000043c1', 'biz-owner@example.test'),
  ('00000000-0000-0000-0000-0000000043c2', 'biz-fairy-admin@example.test'),
  ('00000000-0000-0000-0000-0000000043c3', 'biz-fairy-editor@example.test'),
  ('00000000-0000-0000-0000-0000000043c4', 'biz-new@example.test'),
  ('00000000-0000-0000-0000-0000000043c5', 'biz-outsider@example.test');
create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000043c1');
select public.bootstrap_owner('Biz HQ');
select pg_temp.as_user('00000000-0000-0000-0000-0000000043c5');
select public.bootstrap_owner('Biz Outsider');
reset role;
create temp table ctx43 (k text primary key, v uuid);
grant all on ctx43 to authenticated;
insert into ctx43 select 'org', id from public.organizations where name = 'Biz HQ';
insert into ctx43 select 'ws_' || lower(w.code), w.id from public.workspaces w join public.organizations o on o.id = w.org_id where o.name = 'Biz HQ';

select set_config('request.jwt.claim.sub', '', false);   -- maintenance context: no signed-in user
-- 1. business identity -------------------------------------------------------------------------------------
do $$
begin
  assert (select array_agg(business_key order by code) from public.workspaces where org_id = (select v from ctx43 where k = 'org'))
       = array['personal_freelance','fairy_nails_spa','kwanjai_farm','company_stucco','baan_suksamran','bang_chan_community','studio_3d'], 'new installs get a business key per workspace';
  assert (select count(*) from public.workspaces w join public.organizations o on o.id = w.org_id where o.name in ('Biz HQ', 'Biz Outsider') and w.business_key = 'fairy_nails_spa') = 2, 'each organisation has its own Fairy workspace';
  begin insert into public.workspaces (org_id, kind, code, name) values ((select v from ctx43 where k = 'org'), 'freelance', 'H', 'Second Fairy Nails');
        assert (select business_key from public.workspaces where code = 'H' and org_id = (select v from ctx43 where k = 'org')) is null, 'a duplicate business does not steal the key';
  end;
  begin update public.workspaces set business_key = 'nonsense' where code = 'H' and org_id = (select v from ctx43 where k = 'org'); assert false, 'unknown key';
  exception when check_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub', '', false);

-- 2. members: workspace admin of Fairy (B) ------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000043c1');
do $$
declare b uuid := (select v from ctx43 where k = 'ws_b');
begin
  assert public.add_workspace_member(b, 'BIZ-FAIRY-ADMIN@example.test', 'admin') = true, 'org owner adds an admin (case-insensitive e-mail)';
  assert public.add_workspace_member(b, 'nobody@example.test', 'viewer') = false, 'unknown e-mail returns false, not an error';
  begin perform public.add_workspace_member(b, 'biz-new@example.test', 'owner'); assert false, 'owner role is not grantable';
  exception when insufficient_privilege then null; end;
  begin perform public.add_workspace_member(b, 'biz-owner@example.test', 'viewer'); assert false, 'org owner already has access';
  exception when unique_violation then null; end;
  assert (select count(*) from public.list_workspace_members(b)) = 2, 'list shows the org owner and the new admin';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000043c2');
do $$
declare b uuid := (select v from ctx43 where k = 'ws_b'); c uuid := (select v from ctx43 where k = 'ws_c');
begin
  assert public.add_workspace_member(b, 'biz-fairy-editor@example.test', 'editor') = true, 'workspace admin adds an editor';
  begin perform public.add_workspace_member(b, 'biz-new@example.test', 'admin'); assert false, 'workspace admin cannot grant admin';
  exception when insufficient_privilege then null; end;
  begin insert into public.workspace_members (workspace_id, user_id, role) values (b, '00000000-0000-0000-0000-0000000043c4', 'admin'); assert false, 'direct admin grant is blocked by policy';
  exception when insufficient_privilege then null; end;
  begin perform public.add_workspace_member(c, 'biz-new@example.test', 'viewer'); assert false, 'admin of Fairy cannot manage Kwanjai';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.workspaces) = 1, 'a Fairy admin sees only Fairy';
  perform public.set_workspace_profile(b, '{"openingHours":"9-18"}'::jsonb);
  begin perform public.set_workspace_profile(b, '[1]'::jsonb); assert false, 'profile must be an object';
  exception when invalid_parameter_value then null; end;
  begin perform public.set_workspace_profile(b, jsonb_build_object('x', repeat('a', 9000))); assert false, 'profile size capped';
  exception when invalid_parameter_value then null; end;
  begin perform public.set_workspace_profile(c, '{"a":1}'::jsonb); assert false, 'cannot set another business profile';
  exception when insufficient_privilege then null; end;
  begin update public.workspaces set business_key = 'kwanjai_farm' where id = b; assert false, 'only the org owner changes business identity';
  exception when insufficient_privilege or unique_violation then null; end;
  update public.workspace_members set role = 'viewer' where workspace_id = b and user_id = '00000000-0000-0000-0000-0000000043c3';
  assert (select role from public.workspace_members where workspace_id = b and user_id = '00000000-0000-0000-0000-0000000043c3') = 'viewer', 'admin can demote an editor';
end $$;

-- 3. editor / viewer cannot manage; isolation ------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000043c3');
do $$
declare b uuid := (select v from ctx43 where k = 'ws_b');
begin
  begin perform public.list_workspace_members(b); assert false, 'non-admin cannot list members';
  exception when insufficient_privilege then null; end;
  begin perform public.add_workspace_member(b, 'biz-new@example.test', 'viewer'); assert false, 'non-admin cannot add';
  exception when insufficient_privilege then null; end;
  begin perform public.set_workspace_profile(b, '{}'::jsonb); assert false, 'viewer cannot edit profile';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.workspaces) = 1, 'a member sees only their own business';
  assert (select count(*) from public.projects) = 0 and (select count(*) from public.ledger_entries) = 0, 'no foreign data';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000043c5');
do $$
begin
  begin perform public.add_workspace_member((select v from ctx43 where k = 'ws_b'), 'biz-new@example.test', 'viewer'); assert false, 'outsider cannot add';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.workspaces where org_id = (select v from ctx43 where k = 'org')) = 0, 'outsider sees nothing of another organisation';
end $$;

-- 4. audit + profile stored ------------------------------------------------------------------------------------
reset role;
do $$
begin
  assert (select count(*) from public.activity_log where entity = 'workspace_members' and workspace_id = (select v from ctx43 where k = 'ws_b')) = 3, 'add admin, add editor and demote are audited; refused attempts leave no trace';
  assert (select settings -> 'profile' ->> 'openingHours' from public.workspaces where id = (select v from ctx43 where k = 'ws_b')) = '9-18', 'profile stored under settings.profile';
end $$;

\echo 'ALL DATABASE TESTS PASSED'
