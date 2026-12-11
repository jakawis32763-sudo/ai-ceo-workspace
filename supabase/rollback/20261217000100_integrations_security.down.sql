-- Rolls back 20261217000100_integrations_security.sql. DESTRUCTIVE for endpoints, delivery logs and rate buckets:
-- take a backup first (docs/15-production-readiness.md §5). Never run on production without the owner's explicit approval.
drop function if exists public.system_purge_operational_data(int);
drop function if exists public.system_record_delivery(uuid, text, text, text, int, uuid);
drop function if exists public.system_get_endpoint(uuid);
drop function if exists public.system_rate_limit_hit(text, int, int);
drop table if exists public.rate_limit_buckets;
drop table if exists public.webhook_deliveries;
drop function if exists public.integration_endpoint_reveal(uuid);
drop table if exists public.integration_endpoints;
drop function if exists public.integration_endpoint_guard();
