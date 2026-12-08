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
