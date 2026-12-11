-- Rolls back 20261214000100_workflow_automation.sql (system-worker functions). Roll back 20261217 first.
-- enqueue_workflow_execution / claim_workflow_execution keep working: they are rewritten as wrappers, so restore the
-- originals from 20261212000100_workflow_foundation.sql if you want the exact M1 bodies back (re-run those two CREATE OR REPLACE statements).
drop function if exists public.system_due_workflow_executions(int);
drop function if exists public.system_claim_workflow_execution(uuid, text, int);
drop function if exists public.system_enqueue_workflow_execution(uuid, text, text, jsonb, uuid, int);
-- the cores are still referenced by the wrappers; restore M1 bodies BEFORE dropping them:
--   \i the two functions from 20261212000100_workflow_foundation.sql
-- drop function if exists public.workflow_claim_core(uuid, text, int);
-- drop function if exists public.workflow_enqueue_core(uuid, text, text, jsonb, uuid, int);
