# 0024: Hybrid helper backend on Supabase

- Status: accepted
- Date: 2026-12-14

## Context

Every read of the client goes to the chain. On the Alchemy free tier `eth_getLogs` accepts 10 blocks per call, so a visit rebuilds presence, trips, and the record list page by page, and every refresh or new device decrypts the whole record book again through the Zama relayer (several seconds per request). Settings, tutorial progress, marked travel posts, and the wildlife journal live in `localStorage` and are lost on another device.

The official Season 5 rules (CLAUDE.md section 1.1) do not forbid off-chain components. The judging criteria require that confidential state stays encrypted on chain (confidentiality design) and that randomness is generated on chain and verifiable (fairness), and that a full round can be played and verified on Sepolia (functionality). The developer asked for a hybrid architecture that makes the game smoother within those rules, on Supabase (Postgres), with a small cron that keeps the free project from pausing.

## Decision

Add an optional helper backend on one Supabase project. The chain stays the only source of truth for the game; Supabase only makes reads faster and keeps opt-in player data across devices.

### What moves to Supabase

| Data | Table | Who writes | Who reads |
|---|---|---|---|
| Public game events (all events of `IDeepPullGame`, args as JSON, bigints as decimal strings) | `game_events` | The `index-events` Edge Function (service role) | Everyone (anon and signed in) |
| How far the index has read | `index_cursor` | The indexer | Everyone |
| Settings, tutorial progress, marked travel posts, wildlife journal | `player_prefs` | The signed in wallet, its own rows only | The signed in wallet, its own rows only |
| Decrypted values of the player, sealed (AES-GCM) in the browser with a key only the wallet can derive | `sealed_cache` | The signed in wallet, its own rows only | The signed in wallet, its own rows only |
| Keep-alive heartbeat | `heartbeat` | The keep-alive cron | Nobody needs to |

### What never moves to Supabase

Cell rolls, record rolls, results, outcomes, content codes, coins, cargo, map count, scan signals, and every other handle in clear; randomness; every gameplay action (register, session, travel, cast, open, sell, purchase, scan, map, missions, museum, reveal); the session key; the decryption permit. The server never holds a decryption right and never sees a cleartext confidential value. `sealed_cache` holds only ciphertext the server cannot open.

### Schema contract (all agents build against this)

All in schema `public`, migrations in `apps/backend/supabase/migrations/`. Addresses are stored lowercase `0x` hex. `chain_id` is the EVM chain id (11155111 for Sepolia), `game` the lowercase game contract address.

- `game_events(chain_id int, game text, block_number bigint, log_index int, tx_hash text, block_time timestamptz, event_name text, player text null, args jsonb, primary key (chain_id, game, block_number, log_index))`. `player` is the indexed `player` argument when the event has one. Indexes on `(chain_id, game, event_name, block_number)` and `(chain_id, game, player, block_number)`. In the `supabase_realtime` publication, so clients can subscribe to inserts.
- `index_cursor(chain_id int, game text, from_block bigint, last_block bigint, updated_at timestamptz, primary key (chain_id, game))`. `from_block` is the deployment block; `last_block` the newest block fully indexed. A reader trusts the index for `[from_block, last_block]` and reads newer blocks from the chain.
- `player_prefs(wallet text, chain_id int, game text, kind text, data jsonb, updated_at timestamptz, primary key (wallet, chain_id, game, kind))`. `kind` in `settings`, `tutorial`, `travel_posts`, `wildlife`. Device-wide settings use `chain_id = 0` and `game = ''`.
- `sealed_cache(wallet text, chain_id int, game text, kind text, iv text, ciphertext text, version int, updated_at timestamptz, primary key (wallet, chain_id, game, kind))`. `kind` is `handles` (a map from handle to cleartext, sealed). `iv` and `ciphertext` are base64.
- `heartbeat(id int primary key, touched_at timestamptz)`.
- SQL function `public.request_wallet() returns text`: the lowercase Ethereum address of the signed in user, read from the JWT that Supabase Web3 sign-in issues, or null. Every row level security policy on `player_prefs` and `sealed_cache` is `wallet = public.request_wallet()` for select, insert, update, and delete. `game_events`, `index_cursor`: select for `anon` and `authenticated`, no write policy (service role only). `heartbeat`: no policy.

### Sign-in

Supabase Auth "Sign in with Web3" (Ethereum, EIP-4361 / SIWE), with the `message` plus `signature` form of `signInWithWeb3` so it works with wagmi wallets and with judge links (a local account signs without a popup). Sign-in is opt-in: a "Sync across devices" control in Settings. The game never asks for this signature on its own. The Supabase auth session (a token, not game data) is kept by supabase-js in `localStorage`.

### Sealed cache

After sign-in the client asks the wallet for one more signature over a fixed message (`Deep Pull sealed cache v1`, the chain id, the game address, and the wallet address). HKDF-SHA-256 of that signature gives an AES-GCM-256 key that lives in memory only. Decrypted values are cached by handle (a handle names one ciphertext, so a changed value has a new handle and a stale entry can never be served for it), sealed with that key, and stored in `sealed_cache`. On load the client unseals the map, shows the cached values at once, and asks the Zama relayer only for handles it does not have. If the wallet's signature is not deterministic the map cannot be unsealed next time; the client then discards it and starts a new one. This is a deliberate, narrow exception to the rule that decrypted values never leave memory: only ciphertext the server cannot read leaves the browser.

### Indexer and keep-alive

`apps/backend/supabase/functions/index-events` (Deno) reads the logs of each season game on Sepolia from `index_cursor.last_block + 1`, page by page within what the RPC accepts (the same rules as `apps/web/src/chain/log-pager.ts`), writes `game_events` and moves the cursor. `pg_cron` with `pg_net` calls it on a short schedule. The RPC URL is a Supabase function secret, never in the repository. The game addresses and the ABI come from `@deeppull/fhe-client` through a generated file in the function folder, never by hand.

Keep-alive: a Vercel Cron job calls `apps/web/api/keepalive.ts` once a day, which updates `heartbeat` through a security definer function `public.touch_heartbeat()` callable by `anon`. With the indexer's schedule, the project sees traffic every few seconds; the daily external call is the guarantee that the free project does not pause during judging.

### Client modules

- `apps/web/src/cloud/client.ts`: `cloudClient()`, the shared client, undefined when `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE` is empty.
- `apps/web/src/cloud/`: sign-in, session state, prefs sync, sealed cache.
- `apps/web/src/chain/`: event reads try the index first for the range it covers and read the rest from the chain; presence also subscribes to realtime inserts.

Every cloud read and write is best effort: on any error, timeout, or missing project, the game behaves exactly as before this ADR.

## Consequences

- Faster first load, presence, trip status, leaderboard, and museum; no 10-block paging for indexed ranges; the record book of a returning player shows at once.
- One more popup for players who opt in to sync (sign-in), and one more for the sealed cache key. Players who do not opt in see no change.
- A new workspace, `apps/backend` (`@deeppull/backend`): Supabase config, migrations, Edge Functions, and their tests. No existing workspace fits a Deno backend with its own deployment.
- The Supabase project, its Web3 auth provider, its function secrets, and the Vercel Cron are set up by the developer (`docs/runbooks/supabase.md`).
- The cast cycle itself is unchanged (about 21 s on Sepolia): it is bounded by the block time and the KMS, which no backend can shorten within the rules.
