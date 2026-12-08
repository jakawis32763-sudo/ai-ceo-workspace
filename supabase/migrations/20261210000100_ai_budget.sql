-- Budget control for AI usage + approval revisions.
-- The owner sets the limits; every AI request records provider-reported token usage.
-- Nothing here changes existing rows.

-- ---------- budget settings (one row per organization, owner-only writes) ----------
create table public.ai_budget_settings (
  org_id               uuid primary key references public.organizations (id) on delete cascade,
  monthly_budget_thb   numeric(10,2) not null default 250 check (monthly_budget_thb > 0),   -- normal operating limit
  general_budget_thb   numeric(10,2) not null default 150 check (general_budget_thb >= 0),  -- light model tasks
  advanced_budget_thb  numeric(10,2) not null default 100 check (advanced_budget_thb >= 0), -- advanced model tasks
  reserve_thb          numeric(10,2) not null default 50  check (reserve_thb >= 0),         -- never spent by the app
  daily_budget_thb     numeric(10,2) check (daily_budget_thb is null or daily_budget_thb > 0),
  max_requests_per_day integer not null default 60 check (max_requests_per_day between 1 and 2000),
  max_agent_depth      smallint not null default 2 check (max_agent_depth between 1 and 4),
  usd_thb              numeric(8,4) not null default 36 check (usd_thb > 0),                -- exchange rate used for cost estimates
  price_light_in_usd   numeric(10,4) not null default 0.10,  -- USD per million tokens
  price_light_out_usd  numeric(10,4) not null default 0.50,
  price_adv_in_usd     numeric(10,4) not null default 2.00,
  price_adv_out_usd    numeric(10,4) not null default 10.00,
  warn_pct             smallint not null default 70 check (warn_pct between 1 and 100),
  restrict_pct         smallint not null default 85 check (restrict_pct between 1 and 100),
  updated_at           timestamptz not null default now(),
  check (general_budget_thb + advanced_budget_thb <= monthly_budget_thb),
  check (warn_pct <= restrict_pct)
);
create trigger ai_budget_settings_touch before update on public.ai_budget_settings for each row execute function public.touch_updated_at();
alter table public.ai_budget_settings enable row level security;
create policy ai_budget_select on public.ai_budget_settings for select using (public.org_role(org_id) is not null);
create policy ai_budget_insert on public.ai_budget_settings for insert with check (public.org_role(org_id) = 'owner');
create policy ai_budget_update on public.ai_budget_settings for update
  using (public.org_role(org_id) = 'owner') with check (public.org_role(org_id) = 'owner');
-- no delete policy: the budget cannot be removed, only edited by the owner

create or replace function public.audit_ai_budget()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into activity_log (org_id, actor_kind, actor_id, action, entity, summary, details)
  values (new.org_id, 'user', auth.uid(), lower(tg_op), 'ai_budget_settings', 'AI budget settings',
          jsonb_build_object('monthly', new.monthly_budget_thb, 'general', new.general_budget_thb,
                             'advanced', new.advanced_budget_thb, 'daily', new.daily_budget_thb,
                             'max_requests_per_day', new.max_requests_per_day, 'max_agent_depth', new.max_agent_depth));
  return new;
end $$;
create trigger ai_budget_settings_audit after insert or update on public.ai_budget_settings for each row execute function public.audit_ai_budget();

-- ---------- usage ledger (append-only; written only through record_ai_usage) ----------
create table public.ai_usage (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references public.organizations (id) on delete cascade,
  workspace_id   uuid references public.workspaces (id) on delete restrict,
  agent_key      text,
  tier           text not null check (tier in ('light', 'advanced')),
  model          text not null,
  input_tokens   integer not null default 0 check (input_tokens >= 0),
  output_tokens  integer not null default 0 check (output_tokens >= 0),
  cost_thb       numeric(12,4) not null default 0 check (cost_thb >= 0),
  usage_reported boolean not null default true,   -- false = estimated because the provider sent no usage
  prompt_hash    text,                            -- detects the same request repeated within minutes
  ref_id         uuid,                            -- agent task or conversation
  created_at     timestamptz not null default now()
);
create index ai_usage_org_time_idx on public.ai_usage (org_id, created_at desc);
create index ai_usage_hash_idx on public.ai_usage (org_id, prompt_hash, created_at desc);
alter table public.ai_usage enable row level security;
create policy ai_usage_select on public.ai_usage for select using (public.org_role(org_id) is not null);

create or replace function public.record_ai_usage(
  p_org uuid, p_workspace uuid, p_agent text, p_tier text, p_model text,
  p_in integer, p_out integer, p_cost numeric, p_reported boolean, p_hash text, p_ref uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if public.org_role(p_org) is null then raise exception 'not a member of this organization' using errcode = '42501'; end if;
  if p_workspace is not null then
    if not exists (select 1 from workspaces w where w.id = p_workspace and w.org_id = p_org) or not public.can_write_ws(p_workspace) then
      raise exception 'no write access to this workspace' using errcode = '42501';
    end if;
  end if;
  insert into ai_usage (org_id, workspace_id, agent_key, tier, model, input_tokens, output_tokens, cost_thb, usage_reported, prompt_hash, ref_id)
  values (p_org, p_workspace, p_agent, p_tier, p_model, greatest(coalesce(p_in, 0), 0), greatest(coalesce(p_out, 0), 0),
          greatest(coalesce(p_cost, 0), 0), coalesce(p_reported, true), p_hash, p_ref)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.record_ai_usage(uuid, uuid, text, text, text, integer, integer, numeric, boolean, text, uuid) from public, anon;
grant execute on function public.record_ai_usage(uuid, uuid, text, text, text, integer, integer, numeric, boolean, text, uuid) to authenticated;

grant select on public.ai_usage to authenticated;
revoke insert, update, delete on public.ai_usage from authenticated;
grant select, insert, update on public.ai_budget_settings to authenticated;
revoke delete on public.ai_budget_settings from authenticated;

-- ---------- approvals: request a revision, keep the history ------------------------------
alter type public.approval_status add value if not exists 'revision_requested';
alter table public.approval_requests
  add column revision_of uuid references public.approval_requests (id) on delete set null,
  add column revision_no smallint not null default 1 check (revision_no between 1 and 20);

create or replace function public.approval_guard()
returns trigger language plpgsql as $$
begin
  if old.status <> 'pending' then
    raise exception 'this approval request was already decided' using errcode = '23514';
  end if;
  if (new.workspace_id, new.brand_id, new.task_id, new.kind, new.title, new.summary, new.payload, new.requested_by_agent, new.requested_by, new.revision_of, new.revision_no)
     is distinct from
     (old.workspace_id, old.brand_id, old.task_id, old.kind, old.title, old.summary, old.payload, old.requested_by_agent, old.requested_by, old.revision_of, old.revision_no) then
    raise exception 'an approval request cannot be edited, only decided' using errcode = '23514';
  end if;
  if new.status::text in ('approved', 'rejected', 'revision_requested') then
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end $$;
