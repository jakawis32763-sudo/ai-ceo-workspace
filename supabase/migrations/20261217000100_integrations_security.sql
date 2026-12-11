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
