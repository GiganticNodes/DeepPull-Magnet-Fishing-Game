# Supabase helper backend

The optional helper backend of ADR 0024 (`docs/adr/0024-hybrid-supabase.md`): one Supabase project that keeps a copy of the public game events, the opt-in player preferences, and the sealed decryption cache. The chain stays the only source of truth. Every confidential value stays encrypted on chain, randomness stays on chain, and the server never holds a decryption right. Without the project the game behaves exactly as before.

This runbook sets the project up once, from a Windows machine, in PowerShell.

## What runs where

| Part                                                            | Lives in                                                                      | Deployed by                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| Tables, row level security, grants                              | `apps/backend/src/db/schema.ts`, migrations in `apps/backend/drizzle/`        | `pnpm --filter @deeppull/backend db:migrate` |
| `request_wallet()`, `touch_heartbeat()`, realtime, the cron job | Custom SQL migrations in `apps/backend/drizzle/`                              | The same command                             |
| The `index-events` Edge Function                                | `apps/backend/supabase/functions/index-events/`                               | `supabase functions deploy` (Supabase CLI)   |
| Function settings                                               | `apps/backend/supabase/config.toml` (`verify_jwt = false` for `index-events`) | Read by the CLI on deploy                    |
| Keep-alive                                                      | `apps/web/api/keepalive.ts`, daily cron in `apps/web/vercel.json`             | Vercel, with the web app                     |

The migrations run in this order (Drizzle Kit applies them in one transaction and records them in `drizzle.__drizzle_migrations`):

1. `0000_helper_functions.sql` (custom): `public.request_wallet()`.
2. `0001_helper_tables.sql` (generated from the schema): `game_events`, `index_cursor`, `player_prefs`, `sealed_cache`, `heartbeat`, their checks, indexes, and policies.
3. `0002_helper_access.sql` (custom): table grants, `public.touch_heartbeat()`, `game_events` in the `supabase_realtime` publication.
4. `0003_index_events_schedule.sql` (custom): `pg_cron`, `pg_net`, `deeppull_private.invoke_index_events()`, and the jobs `deeppull-index-events` (every 30 seconds) and `deeppull-cron-history-cleanup` (daily).

### How the signed in wallet is found

Players sign in with Supabase "Sign in with Web3" (Ethereum, EIP-4361), see https://supabase.com/docs/guides/auth/auth-web3. The session JWT's `sub` claim is the user id (`auth.uid()`). Supabase Auth stores the wallet as that user's identity in `auth.identities`, with `provider = 'web3'` and `provider_id = 'web3:ethereum:<address as signed>'` (Supabase Auth source, `internal/api/web3.go` and `internal/models/identity.go`). `public.request_wallet()` reads that row and returns the address in lowercase. It does not read the copy in the JWT's `user_metadata.custom_claims.address`, because a signed in user can rewrite `user_metadata` (https://supabase.com/docs/guides/database/postgres/row-level-security#helper-functions). A user with two Ethereum identities gets null; manual identity linking stays off.

## Before you start

1. A Supabase account. The Free plan is enough.
2. The Supabase CLI, installed without npm. The `supabase` npm package downloads its binary in a `postinstall` script, which this repository does not run. Use Scoop (https://supabase.com/docs/guides/local-development/cli/getting-started):

   ```powershell
   # Once, if Scoop is not installed: https://scoop.sh
   Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
   Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression

   scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
   scoop install supabase
   supabase --version
   ```

   Or download `supabase_windows_amd64.tar.gz` from https://github.com/supabase/cli/releases, check it against the release's `checksums.txt`, unpack `supabase.exe`, and put its folder on `PATH`.

3. `pnpm install` and `pnpm build` have run, so `@deeppull/fhe-client` is built (the codegen of step 4 reads it).

Docker is not needed: the CLI is used only to deploy the Edge Function and set its secrets.

## 1. Create the project

1. Create a project at https://supabase.com/dashboard (or https://database.new). Pick the region closest to the players and a strong database password; store the password in your password manager.
2. Note the project ref (the `<ref>` of `https://<ref>.supabase.co`).
3. In **Settings > API keys**, note the publishable key (`sb_publishable_...`, public) and the `default` secret key (`sb_secret_...`, secret). Legacy `anon` and `service_role` keys also work but are deprecated (https://supabase.com/docs/guides/api/api-keys).

## 2. Turn on Sign in with Web3

1. **Authentication > Sign In / Providers**: enable **Web3 Wallet** and its **Ethereum** option.
2. **Authentication > URL Configuration**: set the Site URL to the production URL of the game and add `http://localhost:5173` to the Redirect URLs, so wallets accept the sign-in message from both (https://supabase.com/docs/guides/auth/auth-web3).
3. Leave manual identity linking off (the default). `apps/backend/supabase/config.toml` records the same settings for the CLI.
4. Optional: lower **Rate Limits > Web3** and turn on CAPTCHA if the project sees abuse.

## 3. Apply the schema

1. In the dashboard, click **Connect** and copy a connection string. Supabase recommends the **Direct connection** for migrations; on an IPv4-only network use the **Session pooler** string (port 5432) instead (https://supabase.com/docs/guides/database/connecting-to-postgres). Put the password into it.
2. Open the root `.env` in an editor (never in a chat or a log) and set:

   ```
   SUPABASE_DB_SECRET_URL=postgresql://...
   ```

   The name contains `SECRET`, so the web build fails if this value ever reaches the browser bundle. It is never a `VITE_` variable.

3. Apply every migration:

   ```powershell
   pnpm --filter @deeppull/backend db:migrate
   ```

4. Check in the **SQL Editor**:

   ```sql
   select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename;
   select tablename from pg_publication_tables where pubname = 'supabase_realtime';
   select jobname, schedule, active from cron.job where jobname like 'deeppull-%';
   ```

   Five tables with `rowsecurity = true`, `game_events` in the publication, and two active jobs.

### Changing the schema later

- Edit `apps/backend/src/db/schema.ts`, then `pnpm --filter @deeppull/backend db:generate`. It writes the next migration and formats `drizzle/meta`.
- For SQL that Drizzle cannot express: `pnpm --filter @deeppull/backend db:generate --custom --name <name>`, then write the SQL into the new file, with `--> statement-breakpoint` between statements.
- Never edit a migration that a project has applied; add a new one. `pnpm --filter @deeppull/backend test` fails when the schema and the migrations disagree, and applies every migration to an in-process Postgres (PGlite with small stand-ins for the Supabase roles, `auth`, `cron`, `net`, and `vault`) to check the SQL and the row level security.

## 4. Deploy the indexer

The `index-events` Edge Function reads the logs of every season game on Sepolia from `index_cursor.last_block + 1`, writes `game_events`, and moves the cursor. It stops after 20 seconds and leaves the newest 2 blocks for the next run. The game addresses, deployment blocks, and the event ABI come from the generated `generated/game.ts`; its dependency is `npm:viem@2.55.19` through the function's `deno.json` (https://supabase.com/docs/guides/functions/dependencies).

1. Regenerate the game module (after every new season deployment or ABI change):

   ```powershell
   pnpm --filter @deeppull/backend codegen
   ```

2. Link the CLI to the project, from the backend workspace:

   ```powershell
   Set-Location apps/backend
   supabase login
   supabase link <ref>
   ```

3. Set the function secrets (https://supabase.com/docs/guides/functions/secrets). Write them into a temporary file outside the repository, push it, and delete it, so the RPC key never lands in the shell history:

   ```powershell
   $secrets = Join-Path $env:TEMP 'deeppull-function-secrets.env'
   notepad $secrets   # SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/<KEY>
                      # INDEX_LOG_SPAN_MAX=10   (the Alchemy free tier answers 10 blocks per eth_getLogs)
   supabase secrets set --env-file $secrets
   Remove-Item $secrets
   supabase secrets list
   ```

   `SUPABASE_URL`, `SUPABASE_SECRET_KEYS`, and `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase; names starting with `SUPABASE_` cannot be set. Use an RPC key of its own for the indexer if you can: at one run every 30 seconds it makes about 3,000 `eth_getLogs` calls a day once caught up.

4. Deploy:

   ```powershell
   supabase functions deploy index-events
   ```

   `config.toml` turns the platform JWT check off for this function (`verify_jwt = false`), because the cron job sends a secret key on `apikey`, not a user JWT; the function checks the key itself against `SUPABASE_SECRET_KEYS` (https://supabase.com/docs/guides/functions/auth#service-to-service-calls). If the CLI asks for Docker to bundle, see `supabase functions deploy --help` for its server-side bundling option.

5. Run it once by hand. A request without a secret key gets 401:

   ```powershell
   $key = Read-Host -AsSecureString 'Secret key'
   $plain = [System.Net.NetworkCredential]::new('', $key).Password
   Invoke-RestMethod -Method Post -Uri 'https://<ref>.supabase.co/functions/v1/index-events' `
     -Headers @{ apikey = $plain } -ContentType 'application/json' -Body '{}'
   Remove-Variable plain
   ```

   The answer lists, per season, the newest indexed block and the rows written. `caughtUp: false` is normal at first: each run reads at most 20 seconds of history. Errors are logged without URLs or keys (**Edge Functions > index-events > Logs**).

## 5. Schedule the indexer

The job `deeppull-index-events` calls the function every 30 seconds with `pg_net` (https://supabase.com/docs/guides/functions/schedule-functions; sub-minute schedules: https://supabase.com/docs/guides/cron/quickstart). It reads its URL and key from Supabase Vault (https://supabase.com/docs/guides/database/vault) and does nothing until both exist. In the **SQL Editor**, once:

```sql
select vault.create_secret('https://<ref>.supabase.co', 'deeppull_project_url');
select vault.create_secret('<sb_secret_... key>', 'deeppull_index_events_key');
```

To replace a value later: `select vault.update_secret((select id from vault.secrets where name = 'deeppull_index_events_key'), '<new key>');`.

Check after a minute:

```sql
select status, return_message, start_time
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'deeppull-index-events')
order by start_time desc limit 5;

select status_code, created from net._http_response order by created desc limit 5;
select game, from_block, last_block, updated_at from public.index_cursor;
```

`pg_net` keeps the decrypted key in `net.http_request_queue` until it sends the request, so any role that can log in to the database can read it in that window (https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357). Do not create other database logins for this project.

## 6. Point the game at the project

Root `.env` (for `pnpm dev`) and the Vercel project's environment variables (Production and Preview):

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE=sb_publishable_...
```

Both are public by design: row level security protects the data. Never put a secret key behind a `VITE_` name.

## 7. Keep the project awake

Supabase pauses a Free project after 7 days with too little activity (https://supabase.com/docs/guides/platform/free-plan-pausing). Two things keep it active:

- The indexer job runs every 30 seconds inside the project.
- The Vercel Cron job of `apps/web/vercel.json` calls `/api/keepalive` once a day (`0 6 * * *`; on the Hobby plan Vercel runs it at some minute of that hour, https://vercel.com/docs/cron-jobs/manage-cron-jobs). The function calls `public.touch_heartbeat()` through the Data API with the publishable key, a request from outside the project every day.

Vercel settings:

1. `SUPABASE_URL` and `SUPABASE_PUBLISHABLE` (Production). Without them the function falls back to `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE`, which Vercel also hands to functions.
2. Optional: `CRON_SECRET`, a random string of at least 16 letters and digits. Vercel then sends it as `Authorization: Bearer <CRON_SECRET>` and the function serves only that request. Redeploy after setting or changing it.
3. Cron jobs run on the production deployment only.

Check: open `https://<site>/api/keepalive` (without `CRON_SECRET` set) or **Observability > Schedules > Cron Jobs > View Logs**. The answer is `{"ok":true}` (200), or `{"ok":false}` (503) when the project is unreachable or not configured. Then in the SQL Editor: `select touched_at from public.heartbeat;`.

## Checklist

- [ ] `db:migrate` ran; five tables with row level security; `game_events` in `supabase_realtime`.
- [ ] Web3 Wallet (Ethereum) enabled; Site URL and `http://localhost:5173` in the Redirect URLs.
- [ ] Function secrets `SEPOLIA_RPC_URL` (and `INDEX_LOG_SPAN_MAX` on the Alchemy free tier) set; `index-events` deployed; a manual run answers 200.
- [ ] Vault secrets `deeppull_project_url` and `deeppull_index_events_key` created; `index_cursor.last_block` moves every 30 seconds.
- [ ] `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE` in the root `.env` and in Vercel; the game loads presence from the index (and still works with both empty).
- [ ] `/api/keepalive` answers `{"ok":true}`; `heartbeat.touched_at` is recent.

## After a new season deployment

1. `pnpm build`, then `pnpm --filter @deeppull/backend codegen` (the generated module gains the new game; the freshness test fails until it does).
2. `supabase functions deploy index-events` from `apps/backend`. The next run creates the new game's cursor at its deployment block and indexes it from there.

## Troubleshooting

| Symptom                                               | Cause and fix                                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `db:migrate` says `SUPABASE_DB_SECRET_URL is not set` | Set it in the root `.env` (step 3).                                                                                                         |
| `db:migrate` cannot connect                           | The direct connection is IPv6 only: use the Session pooler string.                                                                          |
| The function answers 401                              | The request has no secret key of this project on `apikey`, or the Vault secret holds a publishable key.                                     |
| The function answers 503 `not configured`             | A function secret is missing; the answer names it.                                                                                          |
| The function answers 502                              | The RPC or the Data API failed; the function log has the redacted reason. A cursor never moves past unread blocks, so the next run resumes. |
| `index_cursor` does not move                          | Check `cron.job_run_details` and `net._http_response`; the Vault secret names must be exactly as in step 5.                                 |
| The client keeps reading the chain                    | `VITE_SUPABASE_*` empty, the cursor does not start at the deployment block, or the index lags. The client then reads the chain by design.   |
