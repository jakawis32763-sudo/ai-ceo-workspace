-- Milestone 4 · Multi-business management. Additive; no existing row is moved or deleted.
-- 1) a stable business identity per workspace  2) validated business-specific profile  3) safe membership management.

-- ---------- 1. business identity ------------------------------------------------------------------------------
alter table public.workspaces add column business_key text
  check (business_key is null or business_key in ('personal_freelance', 'fairy_nails_spa', 'kwanjai_farm', 'company_stucco',
                                                  'baan_suksamran', 'bang_chan_community', 'studio_3d'));
create unique index workspaces_business_key_uq on public.workspaces (org_id, business_key) where business_key is not null;

create or replace function public.infer_business_key(p_kind public.workspace_kind, p_name text)
returns text language sql immutable as $$
  select case
    when p_name ilike '%fairy nail%'      then 'fairy_nails_spa'
    when p_name ilike '%kwanjai%'         then 'kwanjai_farm'
    when p_name ilike '%baan suksamran%'  then 'baan_suksamran'
    when p_kind = 'village_admin'         then 'bang_chan_community'
    when p_kind = 'studio_3d'             then 'studio_3d'
    when p_kind = 'company'               then 'company_stucco'
    when p_name ilike 'personal%'         then 'personal_freelance'
  end
$$;

-- Fill the column for existing rows only where it is still empty and the match is unambiguous within the organisation.
update public.workspaces w set business_key = public.infer_business_key(w.kind, w.name)
 where w.business_key is null and public.infer_business_key(w.kind, w.name) is not null
   and not exists (select 1 from public.workspaces o where o.org_id = w.org_id and o.id <> w.id
                    and (o.business_key = public.infer_business_key(w.kind, w.name)
                         or (o.business_key is null and public.infer_business_key(o.kind, o.name) = public.infer_business_key(w.kind, w.name))));

create or replace function public.workspaces_business_key_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.business_key is null and not exists (select 1 from public.workspaces o where o.org_id = new.org_id
                                                  and o.business_key = public.infer_business_key(new.kind, new.name)) then
      new.business_key := public.infer_business_key(new.kind, new.name);
    end if;
  elsif new.business_key is distinct from old.business_key and auth.uid() is not null
        and public.org_role(new.org_id) is distinct from 'owner' then   -- no signed-in user = migration / maintenance
    raise exception 'only the organisation owner can change which business a workspace is' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger workspaces_business_key_guard before insert or update on public.workspaces
  for each row execute function public.workspaces_business_key_guard();

-- ---------- 2. business-specific profile ----------------------------------------------------------------------
-- The shape per business is validated in the application (src/lib/business). The database enforces who and how big.
create or replace function public.set_workspace_profile(p_ws uuid, p_profile jsonb)
returns void language plpgsql as $$
begin
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' then raise exception 'profile must be an object' using errcode = '22023'; end if;
  if length(p_profile::text) > 8000 then raise exception 'profile is too large' using errcode = '22023'; end if;
  if not public.can_admin_ws(p_ws) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.workspaces set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{profile}', p_profile, true) where id = p_ws;
  if not found then raise exception 'workspace not found' using errcode = 'P0002'; end if;
end $$;

-- ---------- 3. memberships ------------------------------------------------------------------------------------
-- Before: a workspace admin could write any row, including granting 'owner'/'admin' to anyone.
-- Now: only the organisation owner/admin may manage owner/admin memberships; a workspace admin manages editors and viewers.
drop policy ws_members_admin on public.workspace_members;
create policy ws_members_insert on public.workspace_members for insert with check (
  public.can_admin_ws(workspace_id)
  and (role in ('editor', 'viewer') or public.org_role((select w.org_id from public.workspaces w where w.id = workspace_id)) in ('owner', 'admin')));
create policy ws_members_update on public.workspace_members for update using (
  public.can_admin_ws(workspace_id)
  and (role in ('editor', 'viewer') or public.org_role((select w.org_id from public.workspaces w where w.id = workspace_id)) in ('owner', 'admin')))
  with check (
  public.can_admin_ws(workspace_id)
  and (role in ('editor', 'viewer') or public.org_role((select w.org_id from public.workspaces w where w.id = workspace_id)) in ('owner', 'admin')));
create policy ws_members_delete on public.workspace_members for delete using (
  public.can_admin_ws(workspace_id)
  and (role in ('editor', 'viewer') or public.org_role((select w.org_id from public.workspaces w where w.id = workspace_id)) in ('owner', 'admin')));

create or replace function public.workspace_member_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.workspace_members := case when tg_op = 'DELETE' then old else new end; org uuid;
begin
  select w.org_id into org from public.workspaces w where w.id = r.workspace_id;
  insert into public.activity_log (org_id, workspace_id, actor_kind, actor_id, action, entity, entity_id, summary, details)
  values (org, r.workspace_id, 'user', auth.uid(), lower(tg_op), 'workspace_members', r.workspace_id, 'membership ' || lower(tg_op),
          jsonb_build_object('user_id', r.user_id, 'role', r.role, 'previous_role', case when tg_op = 'UPDATE' then old.role end));
  return r;
end $$;
create trigger workspace_members_audit after insert or update or delete on public.workspace_members
  for each row execute function public.workspace_member_audit();

-- Admins see who has access (with email). Everyone else gets nothing.
create or replace function public.list_workspace_members(p_ws uuid)
returns table (user_id uuid, email text, display_name text, role public.member_role, via text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_admin_ws(p_ws) then raise exception 'not allowed' using errcode = '42501'; end if;
  return query
    select m.user_id, u.email::text, p.display_name, m.role, 'workspace'::text
      from public.workspace_members m join auth.users u on u.id = m.user_id left join public.profiles p on p.id = m.user_id
     where m.workspace_id = p_ws
    union all
    select om.user_id, u.email::text, p.display_name, om.role, 'organisation'::text
      from public.workspaces w join public.org_members om on om.org_id = w.org_id and om.role in ('owner', 'admin')
      join auth.users u on u.id = om.user_id left join public.profiles p on p.id = om.user_id
     where w.id = p_ws
    order by 4, 2;
end $$;

-- Add an existing account to a workspace. The same answer is returned whether or not the e-mail exists (no account probing).
create or replace function public.add_workspace_member(p_ws uuid, p_email text, p_role public.member_role)
returns boolean language plpgsql security definer set search_path = public as $$
declare uid uuid; org uuid;
begin
  select w.org_id into org from public.workspaces w where w.id = p_ws;
  if org is null or not public.can_admin_ws(p_ws) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role = 'owner' then raise exception 'the owner role belongs to the organisation, not to a workspace' using errcode = '42501'; end if;
  -- org_role is NULL for people who are not organisation members, so the test must be NULL-safe.
  if p_role = 'admin' and not coalesce(public.org_role(org) in ('owner', 'admin'), false) then raise exception 'only an organisation admin can grant admin' using errcode = '42501'; end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
  if uid is null then return false; end if;
  if exists (select 1 from public.org_members om where om.org_id = org and om.user_id = uid and om.role in ('owner', 'admin'))
     or exists (select 1 from public.organizations o where o.id = org and o.owner_id = uid) then
    raise exception 'this person already has organisation-level access' using errcode = '23505';
  end if;
  insert into public.workspace_members (workspace_id, user_id, role) values (p_ws, uid, p_role)
    on conflict (workspace_id, user_id) do update set role = excluded.role
    where public.workspace_members.role in ('editor', 'viewer') or coalesce(public.org_role(org) in ('owner', 'admin'), false);
  return true;
end $$;

revoke all on function public.list_workspace_members(uuid), public.add_workspace_member(uuid, text, public.member_role),
  public.set_workspace_profile(uuid, jsonb) from public, anon;
grant execute on function public.list_workspace_members(uuid), public.add_workspace_member(uuid, text, public.member_role),
  public.set_workspace_profile(uuid, jsonb) to authenticated;
