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
