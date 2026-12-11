-- AI CEO Workspace: Milestones 1-7 in one file, for the Supabase SQL editor.
-- PRECONDITIONS: migrations up to 20261211000100 are already applied. Take a backup FIRST (scripts/backup.sh or Supabase PITR).
-- Run it once, as a whole. Every statement is additive; nothing existing is dropped. Rollback files: supabase/rollback/.
begin;

-- ===== 20261212000100_workflow_foundation.sql =====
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

-- ===== 20261213000100_workflow_drafts.sql =====
-- Milestone 2 · Visual builder: one editable draft per workflow, kept apart from the immutable published versions.
-- Additive. Autosave churn is deliberately NOT audited; publishing, activating and restoring are (via workflows / versions).

create table public.workflow_drafts (
  workflow_id    uuid primary key,
  workspace_id   uuid not null,
  graph          jsonb not null check (jsonb_typeof(graph) = 'object' and pg_column_size(graph) < 262144),
  revision       int  not null default 1 check (revision > 0),     -- optimistic concurrency: two tabs cannot silently overwrite each other
  base_version_id uuid,                                            -- the published version this draft was started from (informational)
  updated_by     uuid default auth.uid() references auth.users (id),
  updated_at     timestamptz not null default now(),
  foreign key (workflow_id, workspace_id) references public.workflows (id, workspace_id) on delete cascade
);

alter table public.workflow_drafts enable row level security;
create policy workflow_drafts_select on public.workflow_drafts for select using (public.can_read_ws(workspace_id));
create policy workflow_drafts_insert on public.workflow_drafts for insert with check (public.can_write_ws(workspace_id));
create policy workflow_drafts_update on public.workflow_drafts for update using (public.can_write_ws(workspace_id)) with check (public.can_write_ws(workspace_id));

-- Saves the draft only if nobody saved since the caller loaded it (p_expected = the revision they saw; 0 = no draft yet).
-- Returns the new revision. SECURITY INVOKER: RLS decides who may write.
create or replace function public.save_workflow_draft(p_workflow uuid, p_graph jsonb, p_expected int, p_base_version uuid default null)
returns int
language plpgsql as $$
declare w public.workflows; r int;
begin
  select * into w from public.workflows where id = p_workflow and deleted_at is null;
  if w.id is null then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  if not public.can_write_ws(w.workspace_id) then raise exception 'not allowed' using errcode = '42501'; end if;

  if p_expected = 0 then
    insert into public.workflow_drafts (workflow_id, workspace_id, graph, base_version_id)
    values (w.id, w.workspace_id, p_graph, coalesce(p_base_version, w.current_version_id))
    on conflict (workflow_id) do nothing
    returning revision into r;
  else
    update public.workflow_drafts
       set graph = p_graph, revision = revision + 1, updated_by = auth.uid(), updated_at = now(),
           base_version_id = coalesce(p_base_version, base_version_id)
     where workflow_id = w.id and revision = p_expected
     returning revision into r;
  end if;
  if r is null then raise exception 'draft was changed elsewhere; reload to continue' using errcode = '40001'; end if;
  return r;
end $$;

grant select, insert, update on public.workflow_drafts to authenticated;
revoke delete on public.workflow_drafts from authenticated;
grant execute on function public.save_workflow_draft(uuid, jsonb, int, uuid) to authenticated;
revoke execute on function public.save_workflow_draft(uuid, jsonb, int, uuid) from public, anon;

-- ===== 20261214000100_workflow_automation.sql =====
-- Milestone 6 · system-worker functions (no signed-in user): used by the webhook intake and the tick route.
-- The tick (cron) and webhook routes run WITHOUT a signed-in user, with the service-role key. They may only use the
-- functions below, which are executable by service_role alone and contain no user-facing shortcuts.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

-- ---------- shared cores (no auth decision of their own; never granted to users directly) ----------------------
create or replace function public.workflow_enqueue_core(
  p_workflow uuid, p_trigger_kind text, p_idempotency_key text, p_input jsonb, p_trigger uuid, p_timeout_ms int)
returns table (execution_id uuid, created boolean)
language plpgsql as $$
declare w public.workflows; e uuid;
begin
  select * into w from public.workflows where id = p_workflow and deleted_at is null;
  if w.id is null then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  if w.current_version_id is null then raise exception 'workflow has no published version' using errcode = '23514'; end if;
  insert into public.workflow_executions
    (workspace_id, workflow_id, version_id, trigger_id, trigger_kind, idempotency_key, input, timeout_at)
  values (w.workspace_id, w.id, w.current_version_id, p_trigger, p_trigger_kind, p_idempotency_key,
          coalesce(p_input, '{}'::jsonb), now() + make_interval(secs => greatest(p_timeout_ms, 1000) / 1000.0))
  on conflict (workflow_id, idempotency_key) do nothing
  returning id into e;
  if e is not null then return query select e, true;
  else return query select x.id, false from public.workflow_executions x where x.workflow_id = w.id and x.idempotency_key = p_idempotency_key;
  end if;
end $$;

create or replace function public.workflow_claim_core(p_execution uuid, p_worker text, p_lease_seconds int)
returns public.workflow_executions
language plpgsql as $$
declare x public.workflow_executions; w public.workflows; busy int;
begin
  select e.* into x from public.workflow_executions e
   where e.id = p_execution
     and ((e.status = 'queued' and e.run_after <= now()) or (e.status = 'running' and e.lease_until < now()))
   for update skip locked;
  if x.id is null then return null; end if;
  select * into w from public.workflows where id = x.workflow_id for update;
  select count(*) into busy from public.workflow_executions e
   where e.workflow_id = x.workflow_id and e.id <> x.id and e.status = 'running' and e.lease_until >= now();
  if busy >= w.max_concurrency then return null; end if;
  update public.workflow_executions
     set status = 'running', locked_by = p_worker, attempts = attempts + 1,
         lease_until = now() + make_interval(secs => p_lease_seconds), started_at = coalesce(started_at, now())
   where id = x.id returning * into x;
  return x;
end $$;
revoke all on function public.workflow_enqueue_core(uuid, text, text, jsonb, uuid, int) from public, anon;
revoke all on function public.workflow_claim_core(uuid, text, int) from public, anon;
grant execute on function public.workflow_enqueue_core(uuid, text, text, jsonb, uuid, int) to authenticated, service_role;
grant execute on function public.workflow_claim_core(uuid, text, int) to authenticated, service_role;

-- User-facing functions keep their M1 behaviour (auth check, then the core under the caller's RLS).
create or replace function public.enqueue_workflow_execution(
  p_workflow uuid, p_trigger_kind text, p_idempotency_key text,
  p_input jsonb default '{}'::jsonb, p_trigger uuid default null, p_timeout_ms int default 600000)
returns table (execution_id uuid, created boolean)
language plpgsql as $$
declare ws uuid;
begin
  select workspace_id into ws from public.workflows where id = p_workflow and deleted_at is null;
  if ws is null then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  if not public.can_write_ws(ws) then raise exception 'not allowed' using errcode = '42501'; end if;
  return query select * from public.workflow_enqueue_core(p_workflow, p_trigger_kind, p_idempotency_key, p_input, p_trigger, p_timeout_ms);
end $$;

create or replace function public.claim_workflow_execution(p_execution uuid, p_worker text, p_lease_seconds int default 60)
returns public.workflow_executions
language plpgsql as $$
declare ws uuid;
begin
  select workspace_id into ws from public.workflow_executions where id = p_execution;
  if ws is not null and not public.can_write_ws(ws) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.workflow_claim_core(p_execution, p_worker, p_lease_seconds);
end $$;

-- ---------- system functions: service_role only ------------------------------------------------------------------
create or replace function public.system_enqueue_workflow_execution(
  p_workflow uuid, p_trigger_kind text, p_idempotency_key text,
  p_input jsonb default '{}'::jsonb, p_trigger uuid default null, p_timeout_ms int default 600000)
returns table (execution_id uuid, created boolean)
language sql security definer set search_path = public as $$
  select * from public.workflow_enqueue_core(p_workflow, p_trigger_kind, p_idempotency_key, p_input, p_trigger, p_timeout_ms)
$$;

create or replace function public.system_claim_workflow_execution(p_execution uuid, p_worker text, p_lease_seconds int default 60)
returns public.workflow_executions
language sql security definer set search_path = public as $$
  select * from public.workflow_claim_core(p_execution, p_worker, p_lease_seconds)
$$;

-- Executions a worker should look at now: queued and past their back-off, or running with an expired lease.
create or replace function public.system_due_workflow_executions(p_limit int default 20)
returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.workflow_executions
   where (status = 'queued' and run_after <= now()) or (status = 'running' and lease_until < now())
   order by run_after limit least(greatest(p_limit, 1), 100)
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'system_enqueue_workflow_execution(uuid, text, text, jsonb, uuid, int)',
    'system_claim_workflow_execution(uuid, text, int)',
    'system_due_workflow_executions(int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ===== 20261215000100_agent_orchestration.sql =====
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

-- ===== 20261216000100_multi_business.sql =====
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

-- ===== 20261217000100_integrations_security.sql =====
-- Milestone 6 · authorized integrations, webhook intake log and rate limiting. Additive.
-- Secrets are NEVER stored: an endpoint's signing secret is derived by the server from a master secret, the endpoint id and
-- secret_version. Rotating = bumping the version. Delivery logs keep outcomes only, never payloads.

create table public.integration_endpoints (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete restrict,
  provider           text not null default 'signed_webhook' check (provider in ('signed_webhook')),
  name               text not null check (length(trim(name)) between 1 and 80),
  status             text not null default 'active' check (status in ('active', 'revoked')),
  workflow_id        uuid not null,
  secret_version     int  not null default 1 check (secret_version between 1 and 1000),
  created_by         uuid default auth.uid() references auth.users (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  revoked_at         timestamptz,
  unique (id, workspace_id),
  foreign key (workflow_id, workspace_id) references public.workflows (id, workspace_id)
);
create index integration_endpoints_ws_idx on public.integration_endpoints (workspace_id, status);
create trigger integration_endpoints_touch before update on public.integration_endpoints for each row execute function public.touch_updated_at();

-- identity and revocation are one-way
create or replace function public.integration_endpoint_guard()
returns trigger language plpgsql as $$
begin
  if (new.workspace_id, new.provider, new.workflow_id) is distinct from (old.workspace_id, old.provider, old.workflow_id) then
    raise exception 'endpoint target cannot be changed; create a new endpoint' using errcode = '23514';
  end if;
  if old.status = 'revoked' and (new.status <> 'revoked' or new.secret_version <> old.secret_version) then
    raise exception 'a revoked endpoint cannot be re-activated' using errcode = '23514';
  end if;
  if new.secret_version < old.secret_version then raise exception 'secret version can only increase' using errcode = '23514'; end if;
  if new.status = 'revoked' and old.status <> 'revoked' then new.revoked_at := now(); end if;
  return new;
end $$;
create trigger integration_endpoints_guard before update on public.integration_endpoints for each row execute function public.integration_endpoint_guard();
create trigger integration_endpoints_audit after insert or update on public.integration_endpoints for each row execute function public.audit_row();

alter table public.integration_endpoints enable row level security;
create policy integration_endpoints_select on public.integration_endpoints for select using (public.can_admin_ws(workspace_id));
create policy integration_endpoints_insert on public.integration_endpoints for insert with check (public.can_admin_ws(workspace_id));
create policy integration_endpoints_update on public.integration_endpoints for update using (public.can_admin_ws(workspace_id)) with check (public.can_admin_ws(workspace_id));
grant select, insert, update on public.integration_endpoints to authenticated;
revoke delete on public.integration_endpoints from authenticated;

-- Revealing a signing secret is itself an audited event.
create or replace function public.integration_endpoint_reveal(p_endpoint uuid)
returns int language plpgsql security definer set search_path = public as $$
declare e public.integration_endpoints; org uuid;
begin
  select * into e from public.integration_endpoints where id = p_endpoint;
  if e.id is null or not public.can_admin_ws(e.workspace_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'active' then raise exception 'endpoint is revoked' using errcode = '23514'; end if;
  select w.org_id into org from public.workspaces w where w.id = e.workspace_id;
  insert into public.activity_log (org_id, workspace_id, actor_kind, actor_id, action, entity, entity_id, summary)
  values (org, e.workspace_id, 'user', auth.uid(), 'reveal_secret', 'integration_endpoints', e.id, e.name);
  return e.secret_version;
end $$;
revoke all on function public.integration_endpoint_reveal(uuid) from public, anon;
grant execute on function public.integration_endpoint_reveal(uuid) to authenticated;

-- ---------- delivery log (outcomes only) -----------------------------------------------------------------------------------------
create table public.webhook_deliveries (
  id            bigint generated always as identity primary key,
  endpoint_id   uuid not null references public.integration_endpoints (id) on delete cascade,
  workspace_id  uuid not null references public.workspaces (id) on delete restrict,
  event_id      text check (event_id is null or length(event_id) <= 200),
  outcome       text not null check (outcome in ('accepted', 'duplicate', 'rejected_signature', 'rejected_stale', 'rejected_payload',
                                                 'rejected_rate', 'rejected_inactive', 'error')),
  detail        text check (detail is null or length(detail) <= 200),
  payload_bytes int,
  execution_id  uuid,
  received_at   timestamptz not null default now()
);
create index webhook_deliveries_ep_idx on public.webhook_deliveries (endpoint_id, received_at desc);
create index webhook_deliveries_ws_idx on public.webhook_deliveries (workspace_id, received_at desc);
alter table public.webhook_deliveries enable row level security;
create policy webhook_deliveries_select on public.webhook_deliveries for select using (public.can_admin_ws(workspace_id));
grant select on public.webhook_deliveries to authenticated;       -- writes: service_role functions only

-- ---------- rate limiting (fixed window, shared across serverless instances) ------------------------------------------
create table public.rate_limit_buckets (
  bucket       text not null check (length(bucket) <= 200),
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (bucket, window_start)
);
alter table public.rate_limit_buckets enable row level security;     -- no policy, no grants: reachable only through the function below
revoke all on public.rate_limit_buckets from public, anon, authenticated;

create or replace function public.system_rate_limit_hit(p_bucket text, p_limit int, p_window_seconds int)
returns table (allowed boolean, remaining int, retry_after_seconds int)
language plpgsql security definer set search_path = public as $$
declare w timestamptz; n int;
begin
  if p_limit < 1 or p_window_seconds < 1 or p_window_seconds > 86400 then raise exception 'invalid limit' using errcode = '22023'; end if;
  w := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limit_buckets (bucket, window_start, hits) values (p_bucket, w, 1)
    on conflict (bucket, window_start) do update set hits = public.rate_limit_buckets.hits + 1
    returning hits into n;
  return query select n <= p_limit, greatest(p_limit - n, 0),
                      case when n <= p_limit then 0 else ceil(extract(epoch from (w + make_interval(secs => p_window_seconds) - now())))::int end;
end $$;

-- ---------- system functions for the webhook route (service_role only) ----------------------------------------------------------
create or replace function public.system_get_endpoint(p_endpoint uuid)
returns table (id uuid, workspace_id uuid, workflow_id uuid, status text, secret_version int, workflow_active boolean)
language sql stable security definer set search_path = public as $$
  select e.id, e.workspace_id, e.workflow_id, e.status, e.secret_version,
         (w.status = 'active' and w.deleted_at is null and w.current_version_id is not null)
    from public.integration_endpoints e join public.workflows w on w.id = e.workflow_id and w.workspace_id = e.workspace_id
   where e.id = p_endpoint
$$;

create or replace function public.system_record_delivery(p_endpoint uuid, p_outcome text, p_event text, p_detail text, p_bytes int, p_execution uuid)
returns void language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  select workspace_id into ws from public.integration_endpoints where id = p_endpoint;
  if ws is null then return; end if;
  insert into public.webhook_deliveries (endpoint_id, workspace_id, event_id, outcome, detail, payload_bytes, execution_id)
  values (p_endpoint, ws, left(p_event, 200), p_outcome, left(p_detail, 200), p_bytes, p_execution);
end $$;

-- Operational data does not grow forever.
create or replace function public.system_purge_operational_data(p_days int default 30)
returns table (deliveries bigint, buckets bigint)
language plpgsql security definer set search_path = public as $$
declare d bigint; b bigint;
begin
  if p_days < 1 then raise exception 'p_days must be >= 1' using errcode = '22023'; end if;
  delete from public.webhook_deliveries where received_at < now() - make_interval(days => p_days); get diagnostics d = row_count;
  delete from public.rate_limit_buckets where window_start < now() - interval '2 days'; get diagnostics b = row_count;
  return query select d, b;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'system_rate_limit_hit(text, int, int)', 'system_get_endpoint(uuid)',
    'system_record_delivery(uuid, text, text, text, int, uuid)', 'system_purge_operational_data(int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ===== 20261218000100_workflow_schedules.sql =====
-- Milestone 7 · schedule triggers and overdue-task events. Additive. Worker-only (service_role) functions.
alter table public.workflow_triggers
  add column next_run_at   timestamptz,
  add column last_fired_at timestamptz;
create index workflow_triggers_due_idx on public.workflow_triggers (next_run_at) where enabled and kind = 'schedule';

-- Due schedule triggers of active workflows. next_run_at null = never initialised (the worker computes it without firing).
create or replace function public.system_due_schedule_triggers(p_limit int default 20)
returns table (id uuid, workflow_id uuid, workspace_id uuid, config jsonb, next_run_at timestamptz)
language sql stable security definer set search_path = public as $$
  select t.id, t.workflow_id, t.workspace_id, t.config, t.next_run_at
    from public.workflow_triggers t
    join public.workflows w on w.id = t.workflow_id and w.workspace_id = t.workspace_id
   where t.kind = 'schedule' and t.enabled and w.status = 'active' and w.deleted_at is null and w.current_version_id is not null
     and (t.next_run_at is null or t.next_run_at <= now())
   order by t.next_run_at nulls first
   limit least(greatest(p_limit, 1), 100)
$$;

-- Compare-and-set: only the worker that still sees `p_expected` moves the trigger forward, so two overlapping ticks never double-fire.
create or replace function public.system_advance_schedule_trigger(p_trigger uuid, p_expected timestamptz, p_next timestamptz, p_fired boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_next <= now() - interval '1 minute' or p_next > now() + interval '400 days' then
    raise exception 'next run is out of range' using errcode = '22023';
  end if;
  update public.workflow_triggers
     set next_run_at = p_next, last_fired_at = case when p_fired then now() else last_fired_at end
   where id = p_trigger and kind = 'schedule' and next_run_at is not distinct from p_expected;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Open tasks past their due date (Asia/Bangkok calendar), only in workspaces that have an enabled task_overdue trigger,
-- and only the last 14 days so an old backlog never floods the queue. Idempotency keys make repeats harmless.
create or replace function public.system_overdue_tasks(p_limit int default 100)
returns table (id uuid, workspace_id uuid, project_id uuid, title text, priority text, due_date date)
language sql stable security definer set search_path = public as $$
  select t.id, t.workspace_id, t.project_id, t.title, t.priority::text, t.due_date
    from public.tasks t
   where t.due_date < (now() at time zone 'Asia/Bangkok')::date
     and t.due_date >= (now() at time zone 'Asia/Bangkok')::date - 14
     and t.status in ('new', 'briefing', 'planning', 'in_progress', 'review', 'waiting_approval')
     and exists (select 1 from public.workflow_triggers g join public.workflows w on w.id = g.workflow_id
                  where g.workspace_id = t.workspace_id and g.kind = 'task_overdue' and g.enabled and w.status = 'active' and w.deleted_at is null)
   order by t.due_date limit least(greatest(p_limit, 1), 500)
$$;

do $$
declare f text;
begin
  foreach f in array array['system_due_schedule_triggers(int)', 'system_advance_schedule_trigger(uuid, timestamptz, timestamptz, boolean)', 'system_overdue_tasks(int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
