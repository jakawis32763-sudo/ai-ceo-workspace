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
