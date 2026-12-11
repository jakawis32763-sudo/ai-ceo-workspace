-- Milestone 1 · Workflow foundation
-- Persistent workflow definitions, immutable versions, triggers, durable executions and step runs.
-- Additive only: no existing table is altered. Every row carries workspace_id and is protected by the
-- same RLS helpers as the rest of the app, so workflows cannot cross workspace boundaries.

create type public.workflow_status as enum ('draft', 'active', 'disabled');
create type public.workflow_execution_status as enum
  ('queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled');
create type public.workflow_step_status as enum
  ('running', 'retry_wait', 'succeeded', 'failed', 'skipped');

-- ---------- workflows (mutable header) -----------------------------------------------
create table public.workflows (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete restrict,
  name               text not null check (length(trim(name)) > 0),
  description        text,
  status             public.workflow_status not null default 'draft',
  current_version_id uuid,
  max_concurrency    int  not null default 1 check (max_concurrency between 1 and 10),
  created_by         uuid default auth.uid() references auth.users (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,                         -- soft delete
  unique (id, workspace_id)
);
create unique index workflows_ws_name_uq on public.workflows (workspace_id, lower(name)) where deleted_at is null;
create index workflows_ws_status_idx on public.workflows (workspace_id, status) where deleted_at is null;

-- ---------- versions (immutable) ------------------------------------------------------
create table public.workflow_versions (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  workflow_id  uuid not null,
  version      int  not null check (version > 0),
  definition   jsonb not null check (jsonb_typeof(definition) = 'object'),
  checksum     text not null,
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  unique (workflow_id, version),
  unique (id, workspace_id),
  unique (id, workflow_id),
  foreign key (workflow_id, workspace_id) references public.workflows (id, workspace_id) on delete restrict
);

alter table public.workflows
  add constraint workflows_current_version_fk
  foreign key (current_version_id, id) references public.workflow_versions (id, workflow_id);

create or replace function public.workflow_version_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'workflow versions are immutable; publish a new version instead' using errcode = '23514';
end $$;
create trigger workflow_versions_immutable before update or delete on public.workflow_versions
  for each row execute function public.workflow_version_immutable();

-- ---------- triggers ------------------------------------------------------------------
create table public.workflow_triggers (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  workflow_id  uuid not null,
  kind         text not null check (kind in (
                 'manual', 'schedule', 'project_created', 'task_created', 'task_completed',
                 'task_overdue', 'approval_requested', 'approval_completed', 'webhook')),
  config       jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  enabled      boolean not null default true,
  created_by   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (workflow_id, workspace_id) references public.workflows (id, workspace_id) on delete cascade
);
create index workflow_triggers_lookup_idx on public.workflow_triggers (workspace_id, kind) where enabled;

-- ---------- executions (durable state) ------------------------------------------------
create table public.workflow_executions (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null,
  workflow_id     uuid not null,
  version_id      uuid not null,
  trigger_id      uuid,
  trigger_kind    text not null,
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  status          public.workflow_execution_status not null default 'queued',
  input           jsonb not null default '{}'::jsonb,
  output          jsonb,
  error           text,
  run_after       timestamptz not null default now(),    -- retry back-off: not claimable before this
  timeout_at      timestamptz not null,
  locked_by       text,
  lease_until     timestamptz,                           -- a worker that dies loses the lease; run is recoverable
  attempts        int not null default 0,                -- number of times a worker claimed it
  requested_by    uuid default auth.uid() references auth.users (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  unique (id, workspace_id),
  unique (workflow_id, idempotency_key),                 -- duplicate-execution protection
  foreign key (workflow_id, workspace_id) references public.workflows (id, workspace_id) on delete restrict,
  foreign key (version_id, workflow_id)   references public.workflow_versions (id, workflow_id),
  foreign key (trigger_id, workspace_id)  references public.workflow_triggers (id, workspace_id) on delete set null (trigger_id)
);
create index workflow_exec_queue_idx on public.workflow_executions (run_after) where status in ('queued', 'running');
create index workflow_exec_ws_idx on public.workflow_executions (workspace_id, created_at desc);
create index workflow_exec_wf_idx on public.workflow_executions (workflow_id, status);

-- ---------- step runs -----------------------------------------------------------------
create table public.workflow_step_runs (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  execution_id  uuid not null,
  step_key      text not null check (step_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  position      int  not null check (position >= 0),
  action        text not null,
  status        public.workflow_step_status not null default 'running',
  attempt       int  not null default 1 check (attempt >= 1),
  input         jsonb,
  output        jsonb,
  error         text,
  next_attempt_at timestamptz,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  updated_at    timestamptz not null default now(),
  unique (execution_id, step_key),                       -- one durable record per step: replays reuse it
  foreign key (execution_id, workspace_id) references public.workflow_executions (id, workspace_id) on delete cascade
);
create index workflow_step_runs_exec_idx on public.workflow_step_runs (execution_id, position);

-- ---------- updated_at -----------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['workflows', 'workflow_triggers', 'workflow_executions', 'workflow_step_runs'] loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------- state-machine guards --------------------------------------------------------
-- Terminal executions never change; only legal transitions are accepted, whoever writes them.
create or replace function public.workflow_execution_guard()
returns trigger language plpgsql as $$
begin
  if (new.workspace_id, new.workflow_id, new.version_id, new.idempotency_key, new.trigger_kind, new.input, new.created_at)
     is distinct from
     (old.workspace_id, old.workflow_id, old.version_id, old.idempotency_key, old.trigger_kind, old.input, old.created_at) then
    raise exception 'workflow execution identity and input cannot be changed' using errcode = '23514';
  end if;
  if old.status in ('completed', 'failed', 'cancelled') then
    raise exception 'workflow execution is already % and cannot change', old.status using errcode = '23514';
  end if;
  if new.status <> old.status and not (
       (old.status = 'queued'           and new.status in ('running', 'cancelled', 'failed'))
    or (old.status = 'running'          and new.status in ('queued', 'waiting_approval', 'completed', 'failed', 'cancelled'))
    or (old.status = 'waiting_approval' and new.status in ('queued', 'running', 'failed', 'cancelled'))) then
    raise exception 'illegal workflow execution transition % -> %', old.status, new.status using errcode = '23514';
  end if;
  if new.status in ('completed', 'failed', 'cancelled') then
    new.finished_at := coalesce(new.finished_at, now());
    new.locked_by := null;
    new.lease_until := null;
  end if;
  return new;
end $$;
create trigger workflow_executions_guard before update on public.workflow_executions
  for each row execute function public.workflow_execution_guard();

create or replace function public.workflow_step_guard()
returns trigger language plpgsql as $$
begin
  if (new.workspace_id, new.execution_id, new.step_key, new.action)
     is distinct from (old.workspace_id, old.execution_id, old.step_key, old.action) then
    raise exception 'workflow step identity cannot be changed' using errcode = '23514';
  end if;
  if old.status in ('succeeded', 'failed', 'skipped') then
    raise exception 'workflow step is already % and cannot change', old.status using errcode = '23514';
  end if;
  return new;
end $$;
create trigger workflow_step_runs_guard before update on public.workflow_step_runs
  for each row execute function public.workflow_step_guard();

-- Only an ACTIVE workflow with a published version may receive executions.
create or replace function public.workflow_execution_insert_guard()
returns trigger language plpgsql as $$
declare w public.workflows;
begin
  select * into w from public.workflows where id = new.workflow_id and workspace_id = new.workspace_id;
  if w.id is null or w.deleted_at is not null or w.status <> 'active' then
    raise exception 'workflow is not active' using errcode = '23514';
  end if;
  if new.status <> 'queued' then
    raise exception 'new workflow executions must start queued' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger workflow_executions_insert_guard before insert on public.workflow_executions
  for each row execute function public.workflow_execution_insert_guard();

-- ---------- RPC: publish a version (atomic, race-safe) ----------------------------------
-- SECURITY INVOKER: RLS decides whether the caller may write this workspace.
create or replace function public.publish_workflow_version(p_workflow uuid, p_definition jsonb, p_activate boolean default false)
returns public.workflow_versions
language plpgsql as $$
declare w public.workflows; v public.workflow_versions; n int;
begin
  select * into w from public.workflows where id = p_workflow and deleted_at is null for update;
  if w.id is null then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  if not public.can_write_ws(w.workspace_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select coalesce(max(version), 0) + 1 into n from public.workflow_versions where workflow_id = w.id;
  insert into public.workflow_versions (workspace_id, workflow_id, version, definition, checksum)
  values (w.workspace_id, w.id, n, p_definition, md5(p_definition::text))
  returning * into v;
  update public.workflows
     set current_version_id = v.id,
         status = case when p_activate then 'active'::public.workflow_status else status end
   where id = w.id;
  return v;
end $$;

-- ---------- RPC: enqueue (idempotent) ------------------------------------------------------
-- Returns the execution id and whether this call created it. A repeated key returns the original run.
create or replace function public.enqueue_workflow_execution(
  p_workflow uuid, p_trigger_kind text, p_idempotency_key text,
  p_input jsonb default '{}'::jsonb, p_trigger uuid default null, p_timeout_ms int default 600000)
returns table (execution_id uuid, created boolean)
language plpgsql as $$
declare w public.workflows; e uuid;
begin
  select * into w from public.workflows where id = p_workflow and deleted_at is null;
  if w.id is null then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  if not public.can_write_ws(w.workspace_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if w.current_version_id is null then raise exception 'workflow has no published version' using errcode = '23514'; end if;
  insert into public.workflow_executions
    (workspace_id, workflow_id, version_id, trigger_id, trigger_kind, idempotency_key, input, timeout_at)
  values (w.workspace_id, w.id, w.current_version_id, p_trigger, p_trigger_kind, p_idempotency_key,
          coalesce(p_input, '{}'::jsonb), now() + make_interval(secs => greatest(p_timeout_ms, 1000) / 1000.0))
  on conflict (workflow_id, idempotency_key) do nothing
  returning id into e;
  if e is not null then
    return query select e, true;
  else
    return query select x.id, false from public.workflow_executions x
      where x.workflow_id = w.id and x.idempotency_key = p_idempotency_key;
  end if;
end $$;

-- ---------- RPC: claim (lease based, concurrency limited, crash recoverable) -----------------
-- Claims a queued run whose back-off has elapsed, or a running run whose lease expired (worker died).
-- The workflow row is locked first, so the concurrency count cannot be raced past max_concurrency.
create or replace function public.claim_workflow_execution(p_execution uuid, p_worker text, p_lease_seconds int default 60)
returns public.workflow_executions
language plpgsql as $$
declare x public.workflow_executions; w public.workflows; busy int;
begin
  select e.* into x from public.workflow_executions e
   where e.id = p_execution
     and ((e.status = 'queued' and e.run_after <= now()) or (e.status = 'running' and e.lease_until < now()))
   for update skip locked;
  if x.id is null then return null; end if;
  if not public.can_write_ws(x.workspace_id) then raise exception 'not allowed' using errcode = '42501'; end if;

  select * into w from public.workflows where id = x.workflow_id for update;
  select count(*) into busy from public.workflow_executions e
   where e.workflow_id = x.workflow_id and e.id <> x.id and e.status = 'running' and e.lease_until >= now();
  if busy >= w.max_concurrency then return null; end if;

  update public.workflow_executions
     set status = 'running', locked_by = p_worker, attempts = attempts + 1,
         lease_until = now() + make_interval(secs => p_lease_seconds),
         started_at = coalesce(started_at, now())
   where id = x.id
   returning * into x;
  return x;
end $$;

-- ---------- RLS --------------------------------------------------------------------------
alter table public.workflows           enable row level security;
alter table public.workflow_versions   enable row level security;
alter table public.workflow_triggers   enable row level security;
alter table public.workflow_executions enable row level security;
alter table public.workflow_step_runs  enable row level security;

create policy workflows_select on public.workflows for select using (public.can_read_ws(workspace_id));
create policy workflows_insert on public.workflows for insert with check (public.can_write_ws(workspace_id));
create policy workflows_update on public.workflows for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));
-- no delete policy: workflows are soft-deleted (deleted_at)

create policy workflow_versions_select on public.workflow_versions for select using (public.can_read_ws(workspace_id));
create policy workflow_versions_insert on public.workflow_versions for insert with check (public.can_write_ws(workspace_id));

create policy workflow_triggers_select on public.workflow_triggers for select using (public.can_read_ws(workspace_id));
create policy workflow_triggers_insert on public.workflow_triggers for insert with check (public.can_write_ws(workspace_id));
create policy workflow_triggers_update on public.workflow_triggers for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));
create policy workflow_triggers_delete on public.workflow_triggers for delete using (public.can_admin_ws(workspace_id));

create policy workflow_executions_select on public.workflow_executions for select using (public.can_read_ws(workspace_id));
create policy workflow_executions_insert on public.workflow_executions for insert with check (public.can_write_ws(workspace_id));
create policy workflow_executions_update on public.workflow_executions for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

create policy workflow_step_runs_select on public.workflow_step_runs for select using (public.can_read_ws(workspace_id));
create policy workflow_step_runs_insert on public.workflow_step_runs for insert with check (public.can_write_ws(workspace_id));
create policy workflow_step_runs_update on public.workflow_step_runs for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

-- ---------- audit (append-only activity_log) -------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['workflows', 'workflow_versions', 'workflow_triggers'] loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t, t);
  end loop;
end $$;

-- Executions: log creation and every status change, but not lease heartbeats.
create or replace function public.workflow_execution_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  select w.org_id into org from workspaces w where w.id = new.workspace_id;
  insert into activity_log (org_id, workspace_id, actor_kind, actor_id, action, entity, entity_id, summary, details)
  values (org, new.workspace_id,
          case when auth.uid() is null then 'system' else 'user' end, auth.uid(),
          case when tg_op = 'INSERT' then 'enqueued' else new.status::text end,
          'workflow_executions', new.id, new.trigger_kind || ' execution',
          jsonb_build_object('workflow_id', new.workflow_id, 'version_id', new.version_id,
                             'from', case when tg_op = 'UPDATE' then old.status::text end,
                             'to', new.status::text, 'error', new.error));
  return new;
end $$;
create trigger workflow_executions_audit after insert or update on public.workflow_executions
  for each row execute function public.workflow_execution_audit();

-- ---------- API privileges (RLS still decides which rows) --------------------------------------
-- Table-level grants only for the new tables, so earlier revokes (ai_usage, activity_log...) stay intact.
grant select, insert, update on public.workflows, public.workflow_triggers,
  public.workflow_executions, public.workflow_step_runs to authenticated;
grant delete on public.workflow_triggers to authenticated;
grant select, insert on public.workflow_versions to authenticated;
-- default privileges from earlier migrations may have granted more; take it back (immutable / soft-delete only)
revoke update, delete on public.workflow_versions from authenticated;
revoke delete on public.workflows, public.workflow_executions, public.workflow_step_runs from authenticated;
grant execute on function public.publish_workflow_version(uuid, jsonb, boolean) to authenticated;
grant execute on function public.enqueue_workflow_execution(uuid, text, text, jsonb, uuid, int) to authenticated;
grant execute on function public.claim_workflow_execution(uuid, text, int) to authenticated;
revoke execute on function public.publish_workflow_version(uuid, jsonb, boolean) from public, anon;
revoke execute on function public.enqueue_workflow_execution(uuid, text, text, jsonb, uuid, int) from public, anon;
revoke execute on function public.claim_workflow_execution(uuid, text, int) from public, anon;
