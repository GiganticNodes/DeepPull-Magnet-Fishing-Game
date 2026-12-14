-- Custom SQL migration of @deeppull/backend (docs/adr/0024-hybrid-supabase.md): the pg_cron job
-- authenticates to the index-events Edge Function with a narrow cron token instead of a secret
-- key of the project.
--
-- Before this migration the job sent a secret key (sb_secret_...) that the developer pasted into
-- Vault as deeppull_index_events_key. That key bypasses row level security everywhere, which is
-- far more power than calling one function needs, and the Supabase MCP server cannot read it, so
-- the setup could not be done through the MCP. Now:
--
--   deeppull_index_events_token  Vault secret created here, once, from 32 random bytes drawn in
--                                SQL (pgcrypto's gen_random_bytes, a strong random source). No
--                                person ever sees or types it. If it exists already, it is kept,
--                                so the migration can run again.
--   deeppull_project_url         https://<project-ref>.supabase.co, still created by hand or by
--                                the MCP (docs/runbooks/supabase.md). Until it exists the job
--                                does nothing.
--
-- The job sends the token on the custom header x-deeppull-cron-token (not on apikey, which the
-- gateway treats as a project key). The function, deployed with verify_jwt = false, asks the
-- database whether the token is right through public.index_events_token_matches(), which only
-- the service role may call; the function calls it with its injected secret key. The token
-- therefore lets a caller do exactly one thing: start an index run.
--
-- Vault: https://supabase.com/docs/guides/database/vault. Supabase installs pgcrypto in the
-- extensions schema of every project (https://supabase.com/docs/guides/database/extensions);
-- the statement below only makes sure of it.
create extension if not exists pgcrypto with schema extensions;
--> statement-breakpoint
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'deeppull_index_events_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'deeppull_index_events_token',
      'Token the deeppull-index-events cron job sends to the index-events Edge Function. ADR 0024.'
    );
  end if;
end
$$;
--> statement-breakpoint
-- public.index_events_token_matches(token): true when `token` is the cron token in Vault.
-- SQL has no constant-time string comparison, so the SHA-256 digests are compared instead: the
-- time taken tells nothing about the token. An empty token or a missing secret never matches.
create or replace function public.index_events_token_matches(token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    bool_or(
      pg_catalog.sha256(pg_catalog.convert_to(token, 'UTF8'))
        = pg_catalog.sha256(pg_catalog.convert_to(secret.decrypted_secret, 'UTF8'))
    ),
    false
  )
  from vault.decrypted_secrets as secret
  where secret.name = 'deeppull_index_events_token'
    and coalesce(token, '') <> ''
    and coalesce(secret.decrypted_secret, '') <> ''
$$;
--> statement-breakpoint
comment on function public.index_events_token_matches(text) is
  'True when the argument is the index-events cron token in Vault. Service role only. ADR 0024.';
--> statement-breakpoint
revoke all on function public.index_events_token_matches(text) from public, anon, authenticated;
--> statement-breakpoint
grant execute on function public.index_events_token_matches(text) to service_role;
--> statement-breakpoint
-- The job's function, replaced: it reads the project URL and the cron token from Vault and sends
-- the token on x-deeppull-cron-token. It never sends a project key. The job of 0003 calls it by
-- name, so the schedule stays as it is.
create or replace function deeppull_private.invoke_index_events()
returns bigint
language plpgsql
volatile
set search_path = ''
as $$
declare
  project_url text;
  cron_token text;
  request_id bigint;
begin
  select decrypted_secret into project_url
  from vault.decrypted_secrets
  where name = 'deeppull_project_url';
  if coalesce(project_url, '') = '' then
    raise notice 'index-events is not scheduled: the Vault secret deeppull_project_url is missing.';
    return null;
  end if;
  select decrypted_secret into cron_token
  from vault.decrypted_secrets
  where name = 'deeppull_index_events_token';
  if coalesce(cron_token, '') = '' then
    raise notice 'index-events is not scheduled: the Vault secret deeppull_index_events_token is missing.';
    return null;
  end if;
  select net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/index-events',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-deeppull-cron-token', cron_token
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) into request_id;
  return request_id;
end;
$$;
--> statement-breakpoint
revoke all on function deeppull_private.invoke_index_events() from public, anon, authenticated;
