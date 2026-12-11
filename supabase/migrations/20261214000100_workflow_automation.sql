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
