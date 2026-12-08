-- Explicit API privileges, so the app works whether or not the Supabase project was created
-- with "Grant API access to new tables automatically". Row Level Security still decides which
-- rows each signed-in user can see or change. `anon` (not signed in) gets nothing.

grant usage on schema public to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- The audit log is written only by the security-definer trigger and is read-only for users.
revoke insert, update, delete on public.activity_log from authenticated;

-- Helper and bootstrap functions used by policies and the app.
grant execute on function public.org_role(uuid)      to authenticated;
grant execute on function public.ws_role(uuid)       to authenticated;
grant execute on function public.can_read_ws(uuid)   to authenticated;
grant execute on function public.can_write_ws(uuid)  to authenticated;
grant execute on function public.can_admin_ws(uuid)  to authenticated;
grant execute on function public.bootstrap_owner(text)        to authenticated;
grant execute on function public.load_demo_data(uuid)         to authenticated;
grant execute on function public.clear_demo_data(uuid)        to authenticated;
