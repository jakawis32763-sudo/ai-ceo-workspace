-- Milestone 3 · AI agent orchestration.
-- Per-agent configuration (extends agent_settings), tracked agent runs, and the workflow step state "waiting_approval".
-- Additive. Agents still run on the signed-in user's session, so Row Level Security bounds what they can touch.

-- ---------- configurable roles ------------------------------------------------------------------------------------
alter table public.agent_settings
  add column instructions_extra text check (instructions_extra is null or length(instructions_extra) <= 1500),
  add column model_tier         text check (model_tier is null or model_tier in ('light', 'advanced')),
  add column tools              text[],                   -- null = the role's default tools
  add column allowed_workspaces uuid[],                   -- null = every workspace the role's kind allows
  add column max_runs_per_day   int  check (max_runs_per_day is null or max_runs_per_day between 1 and 500),
  add column max_output_tokens  int  check (max_output_tokens is null or max_output_tokens between 200 and 4000),
  add column require_approval   boolean not null default false;

create or replace function public.audit_agent_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into activity_log (org_id, actor_kind, actor_id, action, entity, summary, details)
  values (new.org_id, 'user', auth.uid(), lower(tg_op), 'agent_settings', new.agent_key,
          jsonb_build_object('enabled', new.enabled, 'autonomy', new.autonomy, 'model_tier', new.model_tier,
                             'tools', new.tools, 'require_approval', new.require_approval,
                             'max_runs_per_day', new.max_runs_per_day, 'max_output_tokens', new.max_output_tokens,
                             'workspace_limited', new.allowed_workspaces is not null));
  return new;
end $$;

-- ---------- tracked runs -------------------------------------------------------------------------------------------
create table public.agent_runs (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references public.organizations (id) on delete cascade,
  workspace_id          uuid not null references public.workspaces (id) on delete restrict,
  agent_key             text not null check (length(agent_key) between 2 and 60),
  source                text not null check (source in ('manual', 'workflow')),
  workflow_execution_id uuid,
  step_key              text,
  idempotency_key       text check (idempotency_key is null or length(idempotency_key) between 1 and 200),
  status                text not null default 'running'
                          check (status in ('running', 'awaiting_approval', 'succeeded', 'failed', 'denied', 'rejected')),
  instruction           text not null check (length(instruction) between 1 and 4000),
  result                text,
  error                 text,
  tier                  text,
  provider              text,
  model                 text,
  input_tokens          int,
  output_tokens         int,
  cost_thb              numeric(12, 4),
  tool_calls            jsonb not null default '[]'::jsonb,   -- what the agent was allowed to read, and what it returned
  config_snapshot       jsonb not null default '{}'::jsonb,   -- the exact configuration this run was authorised under
  approval_id           uuid references public.approval_requests (id) on delete set null,
  attempts              int not null default 1,
  requested_by          uuid default auth.uid() references auth.users (id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  finished_at           timestamptz,
  unique (id, workspace_id),
  foreign key (workflow_execution_id, workspace_id) references public.workflow_executions (id, workspace_id) on delete set null (workflow_execution_id)
);
create unique index agent_runs_idem_uq on public.agent_runs (org_id, idempotency_key) where idempotency_key is not null;
create index agent_runs_ws_idx    on public.agent_runs (workspace_id, created_at desc);
create index agent_runs_agent_idx on public.agent_runs (org_id, agent_key, created_at desc);
create index agent_runs_approval_idx on public.agent_runs (approval_id) where approval_id is not null;
create trigger agent_runs_touch before update on public.agent_runs for each row execute function public.touch_updated_at();

-- State machine: finished runs never change; an awaiting run can only be released or closed.
create or replace function public.agent_run_guard()
returns trigger language plpgsql as $$
begin
  if (new.org_id, new.workspace_id, new.agent_key, new.source, new.instruction, new.idempotency_key)
     is distinct from (old.org_id, old.workspace_id, old.agent_key, old.source, old.instruction, old.idempotency_key) then
    raise exception 'agent run identity cannot be changed' using errcode = '23514';
  end if;
  if old.status in ('succeeded', 'failed', 'denied', 'rejected') then
    raise exception 'agent run is already % and cannot change', old.status using errcode = '23514';
  end if;
  if old.status = 'awaiting_approval' and new.status not in ('awaiting_approval', 'succeeded', 'rejected', 'failed') then
    raise exception 'illegal agent run transition % -> %', old.status, new.status using errcode = '23514';
  end if;
  if new.status in ('succeeded', 'failed', 'denied', 'rejected') then new.finished_at := coalesce(new.finished_at, now()); end if;
  return new;
end $$;
create trigger agent_runs_guard before update on public.agent_runs for each row execute function public.agent_run_guard();

-- audit: creation and every status change (the prompt/result text is not copied into the log)
create or replace function public.agent_run_audit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  insert into activity_log (org_id, workspace_id, actor_kind, actor_id, action, entity, entity_id, summary, details)
  values (new.org_id, new.workspace_id, case when auth.uid() is null then 'system' else 'agent' end, auth.uid(),
          case when tg_op = 'INSERT' then 'started' else new.status end, 'agent_runs', new.id, new.agent_key || ' (' || new.source || ')',
          jsonb_build_object('status', new.status, 'tools', (select coalesce(jsonb_agg(t ->> 'tool'), '[]'::jsonb) from jsonb_array_elements(new.tool_calls) t),
                             'approval_id', new.approval_id, 'workflow_execution_id', new.workflow_execution_id));
  return new;
end $$;
create trigger agent_runs_audit after insert or update on public.agent_runs for each row execute function public.agent_run_audit();

alter table public.agent_runs enable row level security;
create policy agent_runs_select on public.agent_runs for select using (public.can_read_ws(workspace_id));
create policy agent_runs_insert on public.agent_runs for insert with check (public.can_write_ws(workspace_id));
create policy agent_runs_update on public.agent_runs for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

grant select, insert, update on public.agent_runs to authenticated;
revoke delete on public.agent_runs from authenticated;

-- ---------- workflow engine: a step may wait for a human --------------------------------------------------------------
alter type public.workflow_step_status add value if not exists 'waiting_approval';
