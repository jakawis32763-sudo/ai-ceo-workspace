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
