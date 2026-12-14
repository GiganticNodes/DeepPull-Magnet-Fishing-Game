-- Custom SQL migration of @deeppull/backend (docs/adr/0024-hybrid-supabase.md): runs the
-- index-events Edge Function every 30 seconds with pg_cron and pg_net, as Supabase describes in
-- https://supabase.com/docs/guides/functions/schedule-functions.
--
-- Supabase Cron takes sub-minute schedules written as '[1-59] seconds' on Postgres 15.1.1.61 and
-- later (https://supabase.com/docs/guides/cron/quickstart). pg_net is asynchronous, so the job
-- itself ends at once; the function's own time budget (20 s) stays under the interval.
--
-- No key is stored here. The job reads two Supabase Vault secrets that the developer creates
-- once (docs/runbooks/supabase.md), following https://supabase.com/docs/guides/database/vault:
--   deeppull_project_url       https://<project-ref>.supabase.co
--   deeppull_index_events_key  a secret key of the project (sb_secret_...), sent on `apikey`
-- Until both exist the job does nothing.
create extension if not exists pg_cron with schema pg_catalog;
--> statement-breakpoint
create extension if not exists pg_net with schema extensions;
--> statement-breakpoint
create schema if not exists deeppull_private;
--> statement-breakpoint
revoke all on schema deeppull_private from public;
--> statement-breakpoint
comment on schema deeppull_private is
  'Deep Pull jobs that are never exposed through the Data API. ADR 0024.';
--> statement-breakpoint
create or replace function deeppull_private.invoke_index_events()
returns bigint
language plpgsql
volatile
set search_path = ''
as $$
declare
  project_url text;
  secret_key text;
  request_id bigint;
begin
  select decrypted_secret into project_url
  from vault.decrypted_secrets
  where name = 'deeppull_project_url';
  select decrypted_secret into secret_key
  from vault.decrypted_secrets
  where name = 'deeppull_index_events_key';
  if coalesce(project_url, '') = '' or coalesce(secret_key, '') = '' then
    raise notice 'index-events is not scheduled: the Vault secrets are missing.';
    return null;
  end if;
  select net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/index-events',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', secret_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) into request_id;
  return request_id;
end;
$$;
--> statement-breakpoint
revoke all on function deeppull_private.invoke_index_events() from public, anon, authenticated;
--> statement-breakpoint
-- Scheduling a job under a name that exists replaces it, so the migration can run again.
select cron.schedule(
  'deeppull-index-events',
  '30 seconds',
  'select deeppull_private.invoke_index_events()'
);
--> statement-breakpoint
-- cron.job_run_details is never cleaned up by itself
-- (https://supabase.com/docs/guides/cron/quickstart#clean-up-job-run-history).
select cron.schedule(
  'deeppull-cron-history-cleanup',
  '17 3 * * *',
  $$
    delete from cron.job_run_details
    where end_time < now() - interval '3 days'
      and jobid in (select jobid from cron.job where jobname like 'deeppull-%')
  $$
);
