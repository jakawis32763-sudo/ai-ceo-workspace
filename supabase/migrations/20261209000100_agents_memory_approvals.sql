-- Phase 3: AI agent team data — settings, conversations, delegated tasks, approvals, memory.
-- The agent registry itself (roles, tools, prompts) lives in code (src/lib/agents/registry.ts);
-- the database stores only what the owner configures and what agents produce.
-- Agents run on the signed-in owner's session, so Row Level Security applies to them exactly
-- as it does to the owner: they can never read another workspace's data.

-- ---------- per-agent owner settings ------------------------------------------
create table public.agent_settings (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  agent_key  text not null check (length(agent_key) between 2 and 60),
  enabled    boolean not null default true,
  autonomy   smallint not null default 2 check (autonomy between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (org_id, agent_key)
);
create trigger agent_settings_touch before update on public.agent_settings for each row execute function public.touch_updated_at();
alter table public.agent_settings enable row level security;
create policy agent_settings_select on public.agent_settings for select using (public.org_role(org_id) is not null);
create policy agent_settings_insert on public.agent_settings for insert with check (public.org_role(org_id) in ('owner', 'admin'));
create policy agent_settings_update on public.agent_settings for update
  using (public.org_role(org_id) in ('owner', 'admin')) with check (public.org_role(org_id) in ('owner', 'admin'));
create policy agent_settings_delete on public.agent_settings for delete using (public.org_role(org_id) in ('owner', 'admin'));

-- settings changes are audited at organization level (no workspace)
create or replace function public.audit_agent_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into activity_log (org_id, actor_kind, actor_id, action, entity, summary, details)
  values (new.org_id, 'user', auth.uid(), lower(tg_op), 'agent_settings', new.agent_key,
          jsonb_build_object('enabled', new.enabled, 'autonomy', new.autonomy));
  return new;
end $$;
create trigger agent_settings_audit after insert or update on public.agent_settings for each row execute function public.audit_agent_settings();

-- ---------- conversations and messages ----------------------------------------
create table public.conversations (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  brand_id     uuid,
  agent_key    text not null,
  title        text not null check (length(trim(title)) > 0),
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (brand_id, workspace_id) references public.brands (id, workspace_id)
);
create index conversations_ws_idx on public.conversations (workspace_id, agent_key, updated_at desc);

create table public.messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null,
  workspace_id    uuid not null,
  role            text not null check (role in ('user', 'assistant')),
  content         text not null check (length(content) > 0),
  provider        text,
  model           text,
  usage           jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  foreign key (conversation_id, workspace_id) references public.conversations (id, workspace_id) on delete cascade
);
create index messages_conv_idx on public.messages (conversation_id, id);

-- ---------- delegated tasks (orchestrator plans) --------------------------------
create type public.agent_task_status as enum ('proposed', 'queued', 'running', 'succeeded', 'failed', 'cancelled');

create table public.agent_tasks (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete restrict,
  brand_id      uuid,
  plan_id       uuid not null,                       -- tasks created by one request share a plan
  position      smallint not null default 0,         -- execution order inside the plan
  agent_key     text not null,
  title         text not null check (length(trim(title)) > 0),
  instruction   text not null,
  status        public.agent_task_status not null default 'proposed',
  result        text,
  error         text,
  approval_kind text check (approval_kind is null or approval_kind in
                  ('publish_post', 'send_document', 'payment', 'delete_record', 'tax_submission', 'sensitive_data', 'legal', 'other')),
  provider      text,
  model         text,
  requested_by  uuid default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  unique (id, workspace_id),
  foreign key (brand_id, workspace_id) references public.brands (id, workspace_id)
);
create index agent_tasks_plan_idx on public.agent_tasks (workspace_id, plan_id, position);

-- ---------- approval requests ---------------------------------------------------------
create type public.approval_status as enum ('pending', 'approved', 'rejected', 'cancelled');

create table public.approval_requests (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete restrict,
  brand_id           uuid,
  task_id            uuid,
  kind               text not null check (kind in
                       ('publish_post', 'send_document', 'payment', 'delete_record', 'tax_submission', 'sensitive_data', 'legal', 'other')),
  title              text not null check (length(trim(title)) > 0),
  summary            text,
  payload            jsonb not null default '{}'::jsonb,
  requested_by_agent text,
  status             public.approval_status not null default 'pending',
  requested_by       uuid default auth.uid() references auth.users (id),
  decided_by         uuid references auth.users (id),
  decided_at         timestamptz,
  decision_note      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  foreign key (brand_id, workspace_id) references public.brands (id, workspace_id),
  foreign key (task_id, workspace_id)  references public.agent_tasks (id, workspace_id) on delete set null (task_id)
);
create index approvals_ws_status_idx on public.approval_requests (workspace_id, status, created_at desc);

-- A decision is final and only the decision fields may change.
create or replace function public.approval_guard()
returns trigger language plpgsql as $$
begin
  if old.status <> 'pending' then
    raise exception 'this approval request was already decided' using errcode = '23514';
  end if;
  if (new.workspace_id, new.brand_id, new.task_id, new.kind, new.title, new.summary, new.payload, new.requested_by_agent, new.requested_by)
     is distinct from
     (old.workspace_id, old.brand_id, old.task_id, old.kind, old.title, old.summary, old.payload, old.requested_by_agent, old.requested_by) then
    raise exception 'an approval request cannot be edited, only decided' using errcode = '23514';
  end if;
  if new.status in ('approved', 'rejected') then
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end $$;
create trigger approval_guard before update on public.approval_requests for each row execute function public.approval_guard();

-- ---------- memory ---------------------------------------------------------------------
create type public.memory_category as enum (
  'owner_preference', 'client_preference', 'brand_guideline', 'design_reference', 'approved_content',
  'rejected_content', 'editing_preference', 'workflow_preference', 'project_history', 'business_rule'
);
create type public.memory_status as enum ('proposed', 'approved', 'rejected', 'retired');

create table public.memories (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  brand_id     uuid,
  client_id    uuid,
  category     public.memory_category not null,
  content      text not null check (length(trim(content)) > 0),
  source       text not null check (source in ('owner_statement', 'approval', 'rejection', 'agent_inference', 'import')),
  source_ref   uuid,
  confidence   numeric(3, 2) not null default 1 check (confidence between 0 and 1),
  status       public.memory_status not null default 'proposed',
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (brand_id, workspace_id)  references public.brands (id, workspace_id),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id)
);
create index memories_scope_idx on public.memories (workspace_id, brand_id, status);

-- ---------- RLS, triggers, audit ---------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['conversations', 'agent_tasks', 'approval_requests', 'memories'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t, t);
    execute format('create policy %I_select on public.%I for select using (public.can_read_ws(workspace_id))', t, t);
    execute format('create policy %I_delete on public.%I for delete using (public.can_admin_ws(workspace_id))', t, t);
  end loop;
end $$;

-- conversations, agent tasks: editors and above
create policy conversations_insert on public.conversations for insert with check (public.can_write_ws(workspace_id));
create policy conversations_update on public.conversations for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));
create policy agent_tasks_insert on public.agent_tasks for insert with check (public.can_write_ws(workspace_id));
create policy agent_tasks_update on public.agent_tasks for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

-- approvals: anyone who can write may ask, only owner/admin may decide
create policy approval_requests_insert on public.approval_requests for insert
  with check (public.can_write_ws(workspace_id) and status = 'pending');
create policy approval_requests_update on public.approval_requests for update
  using (public.can_admin_ws(workspace_id)) with check (public.can_admin_ws(workspace_id));

-- memories: agents may only propose; the owner approves
create policy memories_insert on public.memories for insert
  with check (public.can_write_ws(workspace_id) and (source <> 'agent_inference' or status = 'proposed'));
create policy memories_update on public.memories for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

-- messages are append-only
alter table public.messages enable row level security;
create policy messages_select on public.messages for select using (public.can_read_ws(workspace_id));
create policy messages_insert on public.messages for insert with check (public.can_write_ws(workspace_id));
create policy messages_delete on public.messages for delete using (public.can_admin_ws(workspace_id));

-- ---------- API privileges for the new tables (RLS still decides which rows) -----------
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke insert, update, delete on public.activity_log from authenticated;
revoke update on public.messages from authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
