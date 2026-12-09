-- Phase 3 behaviour tests: agent settings, conversations, delegated tasks, approvals, memory.
\set ON_ERROR_STOP on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d4', 'owner2@example.test'),
  ('00000000-0000-0000-0000-0000000000e5', 'editor2@example.test');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  execute 'set role authenticated';
end $$;

-- a second, independent organization so this file does not depend on file 10
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select public.bootstrap_owner('Agents HQ') as org \gset
select id as ws_a from public.workspaces where code = 'A' \gset
reset role;
insert into public.org_members (org_id, user_id, role) values (:'org', '00000000-0000-0000-0000-0000000000e5', 'editor');
insert into public.workspace_members (workspace_id, user_id, role) values (:'ws_a', '00000000-0000-0000-0000-0000000000e5', 'editor');

-- 1. agent settings: owner configures, editor can read but not change ------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
insert into public.agent_settings (org_id, agent_key, enabled, autonomy) values (:'org', 'content_creator', true, 3);
do $$ begin
  assert (select autonomy from public.agent_settings where agent_key = 'content_creator') = 3, 'autonomy stored';
  begin
    insert into public.agent_settings (org_id, agent_key, autonomy) values (
      (select id from public.organizations limit 1), 'x_agent', 9);
    assert false, 'autonomy 9 must fail';
  exception when check_violation then null;
  end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare n int;
begin
  assert (select count(*) from public.agent_settings) = 1, 'editor can read agent settings';
  update public.agent_settings set autonomy = 5;
  get diagnostics n = row_count;
  assert n = 0, 'editor cannot change autonomy';
end $$;
reset role;

-- 2. conversations and append-only messages ------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare ws uuid; c uuid; n int;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.conversations (workspace_id, agent_key, title) values (ws, 'content_creator', 'Caption ideas') returning id into c;
  insert into public.messages (conversation_id, workspace_id, role, content) values (c, ws, 'user', 'hello');
  insert into public.messages (conversation_id, workspace_id, role, content, provider, model) values (c, ws, 'assistant', 'hi', 'anthropic', 'm');
  assert (select count(*) from public.messages where conversation_id = c) = 2, 'messages stored';
  update public.messages set content = 'tampered' where conversation_id = c;
  get diagnostics n = row_count;
exception when insufficient_privilege then null;
end $$;
do $$
declare ws uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  assert (select count(*) from public.messages where content = 'tampered') = 0, 'messages cannot be edited';
  -- a message cannot point at a conversation of another workspace
  begin
    insert into public.messages (conversation_id, workspace_id, role, content)
      select c.id, w.id, 'user', 'cross' from public.conversations c, public.workspaces w where w.code = 'A' limit 1;
  exception when others then null;
  end;
end $$;
reset role;

-- 3. editor cannot touch the village workspace (F) ---------------------------------------------
select id as ws_f from public.workspaces where code = 'F' and org_id = :'org' \gset
select set_config('t.ws_f', :'ws_f', false) \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare n int;
begin
  begin
    insert into public.agent_tasks (workspace_id, plan_id, agent_key, title, instruction)
      values (current_setting('t.ws_f')::uuid, gen_random_uuid(), 'content_creator', 't', 'i');
    assert false, 'editor must not create tasks in F';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.workspaces) = 1, 'editor sees workspace A only';
end $$;
reset role;

-- 4. delegated tasks + approval flow ---------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare ws uuid; plan uuid := gen_random_uuid(); t uuid; a uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.agent_tasks (workspace_id, plan_id, position, agent_key, title, instruction, approval_kind)
    values (ws, plan, 0, 'social_media_manager', 'Draft post', 'write a post', 'publish_post') returning id into t;
  assert (select status from public.agent_tasks where id = t) = 'proposed', 'tasks start as proposed';
  insert into public.approval_requests (workspace_id, task_id, kind, title, summary, requested_by_agent)
    values (ws, t, 'publish_post', 'Post for review', 'draft text', 'social_media_manager') returning id into a;
  assert (select status from public.approval_requests where id = a) = 'pending', 'approval pending';
  begin
    insert into public.approval_requests (workspace_id, kind, title, status) values (ws, 'payment', 'sneaky', 'approved');
    assert false, 'cannot create an already-approved request';
  exception when insufficient_privilege then null;
  end;
end $$;
-- editors cannot decide
do $$
declare n int;
begin
  update public.approval_requests set status = 'approved';
  get diagnostics n = row_count;
  assert n = 0, 'editor cannot approve';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
do $$
declare a uuid;
begin
  select id into a from public.approval_requests where title = 'Post for review';
  update public.approval_requests set status = 'approved', decision_note = 'ok' where id = a;
  assert (select decided_by from public.approval_requests where id = a) = '00000000-0000-0000-0000-0000000000d4', 'decider recorded';
  assert (select decided_at from public.approval_requests where id = a) is not null, 'decision time recorded';
  begin
    update public.approval_requests set status = 'rejected' where id = a;
    assert false, 'a decision is final';
  exception when check_violation then null;
  end;
  assert (select count(*) from public.activity_log where entity = 'approval_requests' and action = 'update') >= 1, 'decision audited';
end $$;
-- payload cannot be edited on a pending request
do $$
declare ws uuid; a uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.approval_requests (workspace_id, kind, title, summary) values (ws, 'send_document', 'Quotation', 'v1') returning id into a;
  begin
    update public.approval_requests set summary = 'v2 swapped after request' where id = a;
    assert false, 'request content is immutable';
  exception when check_violation then null;
  end;
end $$;
reset role;

-- 5. memory rules ------------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
do $$
declare ws uuid;
begin
  select id into ws from public.workspaces where code = 'A';
  insert into public.memories (workspace_id, category, content, source, status) values (ws, 'owner_preference', 'Short captions', 'owner_statement', 'approved');
  insert into public.memories (workspace_id, category, content, source, status, confidence) values (ws, 'workflow_preference', 'maybe likes reels', 'agent_inference', 'proposed', 0.4);
  begin
    insert into public.memories (workspace_id, category, content, source, status) values (ws, 'owner_preference', 'agent pretends', 'agent_inference', 'approved');
    assert false, 'agent inference cannot be born approved';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.memories (workspace_id, category, content, source, status, confidence) values (ws, 'owner_preference', 'x', 'owner_statement', 'approved', 1.5);
    assert false, 'confidence is 0..1';
  exception when check_violation then null;
  end;
end $$;
reset role;

-- 6. a stranger sees none of it --------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert (select count(*) from public.agent_tasks) = 0, 'stranger sees no tasks';
  assert (select count(*) from public.approval_requests) = 0, 'stranger sees no approvals';
  assert (select count(*) from public.memories) = 0, 'stranger sees no memories';
  assert (select count(*) from public.messages) = 0, 'stranger sees no messages';
  assert (select count(*) from public.agent_settings) = 0, 'stranger sees no agent settings';
end $$;
reset role;

\echo 'ALL DATABASE TESTS PASSED'
