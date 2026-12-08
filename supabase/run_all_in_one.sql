-- ===== 20261207000100_foundation.sql =====
-- =====================================================================
-- AI CEO WORKSPACE — Phase 1 foundation
-- Tenancy (organization) → workspaces (A/B/C/D) → clients / brands /
-- projects / tasks.  Every business row carries workspace_id so Row Level
-- Security can enforce workspace boundaries even for a single owner.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- enums ----------------------------------------------------
create type public.workspace_kind as enum ('freelance', 'studio_3d', 'village_admin', 'company');
create type public.member_role    as enum ('owner', 'admin', 'editor', 'viewer');
create type public.brand_status   as enum ('active', 'inactive', 'pending_confirmation', 'archived');
create type public.client_status  as enum ('lead', 'active', 'paused', 'former');
create type public.work_status    as enum (
  'new', 'briefing', 'planning', 'in_progress', 'review',
  'waiting_approval', 'completed', 'invoiced', 'paid', 'cancelled'
);
create type public.priority_level as enum ('low', 'medium', 'high', 'urgent');

-- ---------- updated_at helper -----------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- profiles ------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  locale       text not null default 'th',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------- tenancy -------------------------------------------------------
create table public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  owner_id   uuid not null references auth.users (id),
  demo_mode  boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.org_members (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.member_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table public.workspaces (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  kind           public.workspace_kind not null,
  code           text not null check (code ~ '^[A-Z]{1,3}$'),
  name           text not null,
  name_th        text,
  -- Legal / tax details are entered by the owner. Never pre-filled.
  legal_name     text,
  tax_id         text,
  address        text,
  phone          text,
  email          text,
  vat_registered boolean not null default false,
  currency       text not null default 'THB',
  -- sensitive_data_enabled gates citizen-record features (Workspace C).
  sensitive_data_enabled boolean not null default false,
  settings       jsonb not null default '{}'::jsonb,
  is_active      boolean not null default true,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, code)
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         public.member_role not null default 'viewer',
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- ---------- access helpers (security definer, no RLS recursion) -------------
create or replace function public.org_role(p_org uuid)
returns public.member_role
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from organizations o where o.id = p_org and o.owner_id = auth.uid())
      then 'owner'::member_role
    else (select m.role from org_members m where m.org_id = p_org and m.user_id = auth.uid())
  end
$$;

-- Effective role in a workspace: org owner/admin inherit; otherwise the
-- explicit workspace membership. Org editors/viewers get NO implicit access,
-- so sensitive workspaces (e.g. village administration) stay closed.
create or replace function public.ws_role(p_ws uuid)
returns public.member_role
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when public.org_role(w.org_id) in ('owner', 'admin')
                 then public.org_role(w.org_id) end
       from workspaces w where w.id = p_ws),
    (select m.role from workspace_members m where m.workspace_id = p_ws and m.user_id = auth.uid())
  )
$$;

create or replace function public.can_read_ws(p_ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.ws_role(p_ws) is not null
$$;

create or replace function public.can_write_ws(p_ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.ws_role(p_ws) in ('owner', 'admin', 'editor'), false)
$$;

create or replace function public.can_admin_ws(p_ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.ws_role(p_ws) in ('owner', 'admin'), false)
$$;

-- ---------- clients -------------------------------------------------------
create table public.clients (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete restrict,
  name          text not null check (length(trim(name)) > 0),
  name_en       text,
  contact_name  text,
  phone         text,
  email         text,
  line_id       text,
  address       text,
  tax_id        text,
  notes         text,
  status        public.client_status not null default 'active',
  is_demo       boolean not null default false,
  created_by    uuid default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, workspace_id)
);
create index clients_ws_idx on public.clients (workspace_id, status);

-- ---------- brands --------------------------------------------------------
create table public.brands (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete restrict,
  client_id        uuid,
  name             text not null check (length(trim(name)) > 0),
  name_th          text,
  status           public.brand_status not null default 'active',
  description      text,
  logo_path        text,                                  -- Supabase Storage path
  colors           jsonb not null default '[]'::jsonb,     -- ["#B9A6E8", ...]
  fonts            jsonb not null default '[]'::jsonb,
  tone_of_voice    text,
  target_audience  text,
  content_strategy text,
  design_references jsonb not null default '[]'::jsonb,
  preferences      text,
  notes            text,
  is_demo          boolean not null default false,
  created_by       uuid default auth.uid() references auth.users (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (id, workspace_id),
  -- a brand may only belong to a client in the SAME workspace
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id)
);
create index brands_ws_idx on public.brands (workspace_id, status);
create unique index brands_ws_name_uq on public.brands (workspace_id, lower(name));

-- ---------- projects ------------------------------------------------------
create table public.projects (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  client_id    uuid,
  brand_id     uuid,
  name         text not null check (length(trim(name)) > 0),
  description  text,
  status       public.work_status not null default 'new',
  priority     public.priority_level not null default 'medium',
  start_date   date,
  due_date     date,
  budget       numeric(14, 2) check (budget is null or budget >= 0),
  is_recurring boolean not null default false,
  is_demo      boolean not null default false,
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, workspace_id),
  check (due_date is null or start_date is null or due_date >= start_date),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id),
  foreign key (brand_id, workspace_id)  references public.brands (id, workspace_id)
);
create index projects_ws_idx on public.projects (workspace_id, status);

-- ---------- tasks ---------------------------------------------------------
create table public.tasks (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete restrict,
  project_id     uuid,
  brand_id       uuid,
  title          text not null check (length(trim(title)) > 0),
  description    text,
  status         public.work_status not null default 'new',
  priority       public.priority_level not null default 'medium',
  start_date     date,
  due_date       date,
  est_minutes    int check (est_minutes is null or est_minutes >= 0),
  actual_minutes int check (actual_minutes is null or actual_minutes >= 0),
  progress       int not null default 0 check (progress between 0 and 100),
  assigned_agent text,            -- agent key; FK to agent registry arrives in Phase 3
  completed_at   timestamptz,
  is_demo        boolean not null default false,
  created_by     uuid default auth.uid() references auth.users (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (brand_id, workspace_id)   references public.brands (id, workspace_id)
);
create index tasks_ws_due_idx on public.tasks (workspace_id, due_date) where status not in ('completed', 'invoiced', 'paid', 'cancelled');

create or replace function public.tasks_set_completed_at()
returns trigger language plpgsql as $$
begin
  if new.status in ('completed', 'invoiced', 'paid') and new.completed_at is null then
    new.completed_at := now();
    new.progress := 100;
  elsif new.status not in ('completed', 'invoiced', 'paid') then
    new.completed_at := null;
  end if;
  return new;
end $$;
create trigger tasks_completed before insert or update of status on public.tasks
  for each row execute function public.tasks_set_completed_at();

-- ---------- updated_at triggers -------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','organizations','workspaces','clients','brands','projects','tasks'] loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------- Row Level Security --------------------------------------------
alter table public.profiles          enable row level security;
alter table public.organizations     enable row level security;
alter table public.org_members       enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.clients           enable row level security;
alter table public.brands            enable row level security;
alter table public.projects          enable row level security;
alter table public.tasks             enable row level security;

create policy profiles_self on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

create policy org_select on public.organizations
  for select using (public.org_role(id) is not null);
create policy org_update on public.organizations
  for update using (public.org_role(id) in ('owner', 'admin'))
  with check (public.org_role(id) in ('owner', 'admin'));

create policy org_members_select on public.org_members
  for select using (public.org_role(org_id) is not null);
create policy org_members_owner on public.org_members
  for all using (public.org_role(org_id) = 'owner') with check (public.org_role(org_id) = 'owner');

create policy ws_select on public.workspaces
  for select using (public.can_read_ws(id));
create policy ws_update on public.workspaces
  for update using (public.can_admin_ws(id)) with check (public.can_admin_ws(id));

create policy ws_members_select on public.workspace_members
  for select using (public.can_read_ws(workspace_id));
create policy ws_members_admin on public.workspace_members
  for all using (public.can_admin_ws(workspace_id)) with check (public.can_admin_ws(workspace_id));

-- Generic CRUD policies for workspace-scoped business tables.
-- Hard deletes require admin; editors archive/cancel instead.
do $$
declare t text;
begin
  foreach t in array array['clients','brands','projects','tasks'] loop
    execute format('create policy %I_select on public.%I for select using (public.can_read_ws(workspace_id))', t, t);
    execute format('create policy %I_insert on public.%I for insert with check (public.can_write_ws(workspace_id))', t, t);
    execute format('create policy %I_update on public.%I for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id))', t, t);
    execute format('create policy %I_delete on public.%I for delete using (public.can_admin_ws(workspace_id))', t, t);
  end loop;
end $$;

-- ---------- profile auto-creation ----------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ===== 20261207000200_finance_core_audit.sql =====
-- =====================================================================
-- Finance core (one ledger per workspace) + recurring items + audit log
-- Formal accounting reports in later phases read ONLY one workspace.
-- Cross-workspace numbers are shown as a "management summary" only.
-- =====================================================================

create type public.entry_type   as enum ('income', 'expense');
create type public.entry_status as enum ('expected', 'settled', 'cancelled');

create table public.ledger_entries (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete restrict,
  entry_type    public.entry_type not null,
  status        public.entry_status not null default 'expected',
  category      text not null default 'uncategorized',
  description   text not null check (length(trim(description)) > 0),
  client_id     uuid,
  project_id    uuid,
  gross_amount  numeric(14, 2) not null check (gross_amount >= 0),
  vat_amount    numeric(14, 2) not null default 0 check (vat_amount >= 0),
  wht_amount    numeric(14, 2) not null default 0 check (wht_amount >= 0),
  -- cash actually received / paid: gross + VAT − withholding tax
  net_amount    numeric(14, 2) generated always as (gross_amount + vat_amount - wht_amount) stored,
  currency      text not null default 'THB',
  document_date date not null default current_date,
  due_date      date,
  settled_date  date,
  -- Thai Section 40 class etc. Left NULL until the owner classifies it.
  income_class  text,
  evidence_path text,
  is_provisional boolean not null default false,
  recurring_item_id uuid,
  is_demo       boolean not null default false,
  created_by    uuid default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (wht_amount <= gross_amount + vat_amount),
  check (status <> 'settled' or settled_date is not null),
  foreign key (client_id, workspace_id)  references public.clients (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id)
);
create index ledger_ws_date_idx on public.ledger_entries (workspace_id, document_date);
create index ledger_ws_open_idx on public.ledger_entries (workspace_id, due_date) where status = 'expected';

create table public.recurring_items (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete restrict,
  entry_type     public.entry_type not null,
  client_id      uuid,
  description    text not null check (length(trim(description)) > 0),
  amount         numeric(14, 2) not null check (amount >= 0),
  wht_rate       numeric(5, 2) check (wht_rate is null or (wht_rate >= 0 and wht_rate <= 100)),
  day_of_month   int check (day_of_month is null or day_of_month between 1 and 31),
  starts_on      date not null default current_date,
  ends_on        date,
  is_provisional boolean not null default false,
  is_active      boolean not null default true,
  notes          text,
  is_demo        boolean not null default false,
  created_by     uuid default auth.uid() references auth.users (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id)
);

alter table public.ledger_entries
  add constraint ledger_recurring_fk foreign key (recurring_item_id) references public.recurring_items (id) on delete set null;

create trigger ledger_entries_touch  before update on public.ledger_entries  for each row execute function public.touch_updated_at();
create trigger recurring_items_touch before update on public.recurring_items for each row execute function public.touch_updated_at();

alter table public.ledger_entries  enable row level security;
alter table public.recurring_items enable row level security;

do $$
declare t text;
begin
  foreach t in array array['ledger_entries','recurring_items'] loop
    execute format('create policy %I_select on public.%I for select using (public.can_read_ws(workspace_id))', t, t);
    execute format('create policy %I_insert on public.%I for insert with check (public.can_write_ws(workspace_id))', t, t);
    execute format('create policy %I_update on public.%I for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id))', t, t);
    execute format('create policy %I_delete on public.%I for delete using (public.can_admin_ws(workspace_id))', t, t);
  end loop;
end $$;

-- ---------- Activity / audit log (append-only) -----------------------------
create table public.activity_log (
  id           bigint generated always as identity primary key,
  -- Plain uuids (no FKs) so audit history survives deletion of the
  -- records it describes. Retention is handled by policy, not cascade.
  org_id       uuid,
  workspace_id uuid,
  actor_kind   text not null default 'user' check (actor_kind in ('user', 'agent', 'system')),
  actor_id     uuid,
  action       text not null,          -- insert / update / delete / custom verb
  entity       text not null,          -- table or domain name
  entity_id    uuid,
  summary      text,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index activity_ws_idx on public.activity_log (workspace_id, created_at desc);
create index activity_org_idx on public.activity_log (org_id, created_at desc);

alter table public.activity_log enable row level security;
create policy activity_select on public.activity_log
  for select using (
    (workspace_id is not null and public.can_read_ws(workspace_id))
    or (workspace_id is null and public.org_role(org_id) in ('owner', 'admin'))
  );
-- No insert/update/delete policies: rows are written only by the
-- security-definer trigger below, and are never edited.

create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r      jsonb := to_jsonb(coalesce(new, old));
  ws     uuid  := coalesce(r ->> 'workspace_id', case when tg_table_name = 'workspaces' then r ->> 'id' end)::uuid;
  org    uuid;
  label  text  := coalesce(r ->> 'name', r ->> 'title', r ->> 'description');
  diff   jsonb := '{}'::jsonb;
begin
  select w.org_id into org from workspaces w where w.id = ws;
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb)
      into diff
      from jsonb_each(to_jsonb(new)) n
      join jsonb_each(to_jsonb(old)) o using (key)
     where n.value is distinct from o.value and n.key not in ('updated_at');
    if diff = '{}'::jsonb then return new; end if;
  end if;
  insert into activity_log (org_id, workspace_id, actor_kind, actor_id, action, entity, entity_id, summary, details)
  values (org, ws, case when auth.uid() is null then 'system' else 'user' end, auth.uid(),
          lower(tg_op), tg_table_name, (r ->> 'id')::uuid, label, diff);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['workspaces','clients','brands','projects','tasks','ledger_entries','recurring_items'] loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t, t);
  end loop;
end $$;

-- ===== 20261207000300_bootstrap_and_demo.sql =====
-- =====================================================================
-- Owner bootstrap: creates the organization, the four financial
-- workspaces and the owner-specified initial brands on first sign-in.
-- Contains NO invented financial, tax, address or bank data.
-- =====================================================================

create or replace function public.bootstrap_owner(p_org_name text default 'AI CEO Workspace')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  ws_a uuid; ws_b uuid; ws_c uuid; ws_d uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select id into v_org from organizations where owner_id = v_uid order by created_at limit 1;
  if v_org is not null then
    return v_org;
  end if;

  insert into organizations (name, owner_id) values (coalesce(nullif(trim(p_org_name), ''), 'AI CEO Workspace'), v_uid)
  returning id into v_org;
  insert into org_members (org_id, user_id, role) values (v_org, v_uid, 'owner');

  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'freelance', 'A', 'Personal Freelance', 'งานฟรีแลนซ์ส่วนตัว', 1) returning id into ws_a;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order, settings)
    values (v_org, 'studio_3d', 'B', '3D Studio', 'สตูดิโอ 3D โมเดล & พิมพ์ 3D', 2,
            jsonb_build_object('stage', 'business_development',
                               'equipment', jsonb_build_array('Bambu Lab A1 Combo'),
                               'software', jsonb_build_array('ZBrush'))) returning id into ws_b;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'village_admin', 'C', 'Village Administration', 'งานผู้ใหญ่บ้าน', 3) returning id into ws_c;
  -- Company name supplied by the owner. Tax ID / address / VAT status left
  -- empty on purpose: the owner fills them in Settings.
  insert into workspaces (org_id, kind, code, name, name_th, legal_name, sort_order)
    values (v_org, 'company', 'D', 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด',
            'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 4) returning id into ws_d;

  -- Initial brands (owner list). Fairy Cafe intentionally excluded.
  -- Owner confirmed on 2026-12-08: The Trust Home is active; both stucco
  -- brands belong to the company workspace (D).
  insert into brands (workspace_id, name, name_th, status, notes) values
    (ws_a, 'Kwanjai Farm',                  'ขวัญใจฟาร์ม',          'active', null),
    (ws_a, 'Fairy Nails & Spa',             'Fairy Nail and Spa',   'active', null),
    (ws_a, 'Baan Suksamran Phetchaburi',    'บ้านสุขสำราญ เพชรบุรี', 'active', null),
    (ws_a, 'Personal Brand',                'แบรนด์ส่วนตัว',        'active', null),
    (ws_a, 'The Trust Home',                'เดอะ ทรัสต์โฮม',        'active', null),
    (ws_c, 'Village Headman Moo 1, Bang Chan', 'ผู้ใหญ่บ้าน หมู่ 1 บางจาน', 'active', null),
    (ws_d, 'Traditional Stucco Craft of Mueang Phetchaburi', 'งานปูนปั้นเมืองเพชร', 'active', null),
    (ws_d, 'Chang Pun Pan Phetchaburi',      'ช่างปูนปั้นเมืองเพชร',  'active', null),
    (ws_d, 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 'active', null);

  -- Owner-stated provisional income: 10,000 THB / month (editable).
  insert into recurring_items (workspace_id, entry_type, description, amount, is_provisional, notes)
    values (ws_c, 'income', 'Village headman monthly compensation (ค่าตอบแทนผู้ใหญ่บ้าน)', 10000, true,
            'Provisional figure stated by the owner. Record actual amounts and payment dates in the ledger.');

  insert into activity_log (org_id, actor_kind, actor_id, action, entity, entity_id, summary)
    values (v_org, 'system', v_uid, 'bootstrap', 'organizations', v_org, 'Organization and workspaces created');

  return v_org;
end $$;

revoke all on function public.bootstrap_owner(text) from public;
grant execute on function public.bootstrap_owner(text) to authenticated;

-- ---------------------------------------------------------------------
-- Demo mode: clearly labelled sample data. Every row is is_demo = true
-- and prefixed "[DEMO]". Never used in production reports when off.
-- ---------------------------------------------------------------------
create or replace function public.load_demo_data(p_org uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  ws_a uuid; ws_d uuid; c1 uuid; c2 uuid; p1 uuid; p2 uuid; b1 uuid;
begin
  if public.org_role(p_org) <> 'owner' or public.org_role(p_org) is null then
    raise exception 'only the owner can load demo data' using errcode = '42501';
  end if;
  if exists (select 1 from organizations where id = p_org and demo_mode) then
    return;
  end if;

  select id into ws_a from workspaces where org_id = p_org and code = 'A';
  select id into ws_d from workspaces where org_id = p_org and code = 'D';

  insert into clients (workspace_id, name, status, is_demo, notes)
    values (ws_a, '[DEMO] Sample Retainer Client', 'active', true, 'Sample data — demo mode only') returning id into c1;
  insert into clients (workspace_id, name, status, is_demo, notes)
    values (ws_d, '[DEMO] Sample Temple Restoration Client', 'active', true, 'Sample data — demo mode only') returning id into c2;
  insert into brands (workspace_id, client_id, name, status, is_demo, colors)
    values (ws_a, c1, '[DEMO] Sample Brand', 'active', true, '["#B9A6E8","#2A2A33"]') returning id into b1;

  insert into projects (workspace_id, client_id, brand_id, name, status, priority, start_date, due_date, is_recurring, is_demo)
    values (ws_a, c1, b1, '[DEMO] Monthly content retainer', 'in_progress', 'high',
            date_trunc('month', current_date)::date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date, true, true)
    returning id into p1;
  insert into projects (workspace_id, client_id, name, status, priority, start_date, due_date, budget, is_demo)
    values (ws_d, c2, '[DEMO] Stucco facade restoration', 'planning', 'medium', current_date, current_date + 45, 150000, true)
    returning id into p2;

  insert into tasks (workspace_id, project_id, brand_id, title, status, priority, due_date, est_minutes, progress, is_demo) values
    (ws_a, p1, b1, '[DEMO] Edit 30-second promo clip', 'in_progress', 'high',   current_date,     120, 40, true),
    (ws_a, p1, b1, '[DEMO] Write captions for 7 posts', 'new',         'medium', current_date + 2,  60,  0, true),
    (ws_a, p1, b1, '[DEMO] Send weekly report',         'new',         'low',    current_date - 1,  30,  0, true),
    (ws_d, p2, null, '[DEMO] Site survey & measurements', 'planning',  'medium', current_date + 5, 240,  0, true);

  insert into ledger_entries (workspace_id, entry_type, status, category, description, client_id, project_id,
                              gross_amount, wht_amount, document_date, due_date, settled_date, is_demo) values
    (ws_a, 'income',  'settled',  'retainer', '[DEMO] Retainer — this month', c1, p1, 15000, 450, current_date, current_date, current_date, true),
    (ws_a, 'income',  'expected', 'project',  '[DEMO] Extra video edit',      c1, p1,  5000, 150, current_date, current_date + 10, null, true),
    (ws_a, 'expense', 'settled',  'software', '[DEMO] Editing software subscription', null, null, 790, 0, current_date, null, current_date, true),
    (ws_d, 'income',  'expected', 'project',  '[DEMO] Facade restoration — deposit', c2, p2, 45000, 1350, current_date, current_date + 7, null, true),
    (ws_d, 'expense', 'settled',  'materials','[DEMO] Lime & sand purchase',  null, p2, 8200, 0, current_date, null, current_date, true);

  update organizations set demo_mode = true where id = p_org;
end $$;

create or replace function public.clear_demo_data(p_org uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.org_role(p_org) is distinct from 'owner' then
    raise exception 'only the owner can clear demo data' using errcode = '42501';
  end if;
  delete from ledger_entries  where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from recurring_items where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from tasks           where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from projects        where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from brands          where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from clients         where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  update organizations set demo_mode = false where id = p_org;
end $$;

revoke all on function public.load_demo_data(uuid)  from public;
revoke all on function public.clear_demo_data(uuid) from public;
grant execute on function public.load_demo_data(uuid)  to authenticated;
grant execute on function public.clear_demo_data(uuid) to authenticated;

-- ===== 20261208000100_calendar_events.sql =====
-- Phase 2: calendar events (meetings, filming, publishing slots, printing, reminders…).
-- Tasks, project deadlines and ledger due dates are shown on the calendar from their own tables.

create type public.event_kind as enum (
  'meeting', 'filming', 'editing', 'content', 'publishing', 'admin',
  'printing_3d', 'payment', 'personal', 'other'
);
create type public.event_repeat as enum ('none', 'daily', 'weekly', 'monthly');

create table public.events (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  brand_id     uuid,
  project_id   uuid,
  title        text not null check (length(trim(title)) > 0),
  kind         public.event_kind not null default 'other',
  starts_at    timestamptz not null,
  ends_at      timestamptz,
  all_day      boolean not null default false,
  location     text,
  notes        text,
  repeat       public.event_repeat not null default 'none',
  repeat_until date,
  is_demo      boolean not null default false,
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at),
  check (repeat = 'none' or repeat_until is null or repeat_until >= starts_at::date),
  foreign key (brand_id, workspace_id)   references public.brands (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id)
);
create index events_ws_start_idx on public.events (workspace_id, starts_at);

create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();
create trigger events_audit after insert or update or delete on public.events for each row execute function public.audit_row();

alter table public.events enable row level security;
create policy events_select on public.events for select using (public.can_read_ws(workspace_id));
create policy events_insert on public.events for insert with check (public.can_write_ws(workspace_id));
create policy events_update on public.events for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));
create policy events_delete on public.events for delete using (public.can_write_ws(workspace_id));

-- demo cleanup must also remove demo events
create or replace function public.clear_demo_data(p_org uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.org_role(p_org) is distinct from 'owner' then
    raise exception 'only the owner can clear demo data' using errcode = '42501';
  end if;
  delete from events          where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from ledger_entries  where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from recurring_items where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from tasks           where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from projects        where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from brands          where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from clients         where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  update organizations set demo_mode = false where id = p_org;
end $$;

-- ===== 20261208000200_api_grants.sql =====
-- Explicit API privileges, so the app works whether or not the Supabase project was created
-- with "Grant API access to new tables automatically". Row Level Security still decides which
-- rows each signed-in user can see or change. `anon` (not signed in) gets nothing.

grant usage on schema public to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- The audit log is written only by the security-definer trigger and is read-only for users.
revoke insert, update, delete on public.activity_log from authenticated;

-- Helper and bootstrap functions used by policies and the app.
grant execute on function public.org_role(uuid)      to authenticated;
grant execute on function public.ws_role(uuid)       to authenticated;
grant execute on function public.can_read_ws(uuid)   to authenticated;
grant execute on function public.can_write_ws(uuid)  to authenticated;
grant execute on function public.can_admin_ws(uuid)  to authenticated;
grant execute on function public.bootstrap_owner(text)        to authenticated;
grant execute on function public.load_demo_data(uuid)         to authenticated;
grant execute on function public.clear_demo_data(uuid)        to authenticated;

