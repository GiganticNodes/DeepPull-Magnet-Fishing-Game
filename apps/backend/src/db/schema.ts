import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { anonRole, authenticatedRole } from 'drizzle-orm/supabase';

/**
 * The schema of the Supabase helper backend, exactly the contract of
 * docs/adr/0024-hybrid-supabase.md. `drizzle-kit generate` turns it into the migrations in
 * `apps/backend/drizzle/`; what Drizzle cannot express (the SQL functions, grants, the realtime
 * publication, and the scheduled indexer) lives in the custom migrations of the same folder.
 *
 * Row level security: every table has it enabled. `player_prefs` and `sealed_cache` are readable
 * and writable by the signed in wallet for its own rows only (`wallet = public.request_wallet()`,
 * defined in the first custom migration). `game_events` and `index_cursor` are readable by
 * everyone and written only by the service role, which bypasses RLS. `heartbeat` has no policy:
 * only `public.touch_heartbeat()` (security definer) writes it.
 *
 * Supabase evaluates `(select fn())` once per statement instead of once per row
 * (https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select).
 */

/** A lowercase `0x` address. */
const ADDRESS = '^0x[0-9a-f]{40}$';
/** A lowercase transaction hash. */
const TX_HASH = '^0x[0-9a-f]{64}$';
/** Largest `player_prefs.data`, in bytes as Postgres stores it. */
const MAX_PREFS_BYTES = 262_144;
/** Largest sealed ciphertext, in base64 characters. */
const MAX_CIPHERTEXT_CHARS = 4_194_304;

/** The signed in wallet, once per statement. */
const ownWallet = sql`(select public.request_wallet())`;

/** The four policies that give the signed in wallet its own rows, and nothing else. */
function ownRowPolicies(table: string) {
  return [
    pgPolicy(`${table}_select_own`, {
      for: 'select',
      to: authenticatedRole,
      using: sql`wallet = ${ownWallet}`,
    }),
    pgPolicy(`${table}_insert_own`, {
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`wallet = ${ownWallet}`,
    }),
    pgPolicy(`${table}_update_own`, {
      for: 'update',
      to: authenticatedRole,
      using: sql`wallet = ${ownWallet}`,
      withCheck: sql`wallet = ${ownWallet}`,
    }),
    pgPolicy(`${table}_delete_own`, {
      for: 'delete',
      to: authenticatedRole,
      using: sql`wallet = ${ownWallet}`,
    }),
  ];
}

/** Public game events, copied from the chain by the `index-events` Edge Function. */
export const gameEvents = pgTable(
  'game_events',
  {
    chainId: integer('chain_id').notNull(),
    game: text('game').notNull(),
    blockNumber: bigint('block_number', { mode: 'bigint' }).notNull(),
    logIndex: integer('log_index').notNull(),
    txHash: text('tx_hash').notNull(),
    blockTime: timestamp('block_time', { withTimezone: true }).notNull(),
    eventName: text('event_name').notNull(),
    player: text('player'),
    args: jsonb('args').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'game_events_pkey',
      columns: [table.chainId, table.game, table.blockNumber, table.logIndex],
    }),
    index('game_events_event_idx').on(
      table.chainId,
      table.game,
      table.eventName,
      table.blockNumber,
    ),
    index('game_events_player_idx').on(table.chainId, table.game, table.player, table.blockNumber),
    check('game_events_game_check', sql`${table.game} ~ ${sql.raw(`'${ADDRESS}'`)}`),
    check('game_events_tx_hash_check', sql`${table.txHash} ~ ${sql.raw(`'${TX_HASH}'`)}`),
    check(
      'game_events_player_check',
      sql`${table.player} is null or ${table.player} ~ ${sql.raw(`'${ADDRESS}'`)}`,
    ),
    check('game_events_args_check', sql`jsonb_typeof(${table.args}) = 'object'`),
    pgPolicy('game_events_select_all', {
      for: 'select',
      to: [anonRole, authenticatedRole],
      using: sql`true`,
    }),
  ],
).enableRLS();

/** How far the index has read each game: complete for `[from_block, last_block]`. */
export const indexCursor = pgTable(
  'index_cursor',
  {
    chainId: integer('chain_id').notNull(),
    game: text('game').notNull(),
    fromBlock: bigint('from_block', { mode: 'bigint' }).notNull(),
    lastBlock: bigint('last_block', { mode: 'bigint' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'index_cursor_pkey', columns: [table.chainId, table.game] }),
    check('index_cursor_game_check', sql`${table.game} ~ ${sql.raw(`'${ADDRESS}'`)}`),
    check('index_cursor_range_check', sql`${table.lastBlock} >= ${table.fromBlock} - 1`),
    pgPolicy('index_cursor_select_all', {
      for: 'select',
      to: [anonRole, authenticatedRole],
      using: sql`true`,
    }),
  ],
).enableRLS();

/** Opt-in settings, tutorial progress, marked travel posts, and the wildlife journal. */
export const playerPrefs = pgTable(
  'player_prefs',
  {
    wallet: text('wallet').notNull(),
    chainId: integer('chain_id').notNull(),
    game: text('game').notNull(),
    kind: text('kind').notNull(),
    data: jsonb('data').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'player_prefs_pkey',
      columns: [table.wallet, table.chainId, table.game, table.kind],
    }),
    check('player_prefs_wallet_check', sql`${table.wallet} ~ ${sql.raw(`'${ADDRESS}'`)}`),
    check(
      'player_prefs_kind_check',
      sql`${table.kind} in ('settings', 'tutorial', 'travel_posts', 'wildlife')`,
    ),
    // Device-wide settings use chain 0 and no game; everything else names its season game.
    check(
      'player_prefs_scope_check',
      sql`(${table.chainId} = 0 and ${table.game} = '') or (${table.chainId} > 0 and ${table.game} ~ ${sql.raw(`'${ADDRESS}'`)})`,
    ),
    check(
      'player_prefs_data_check',
      sql`pg_column_size(${table.data}) <= ${sql.raw(String(MAX_PREFS_BYTES))}`,
    ),
    ...ownRowPolicies('player_prefs'),
  ],
).enableRLS();

/** Decrypted values of the player, sealed in the browser with a key only the wallet derives. */
export const sealedCache = pgTable(
  'sealed_cache',
  {
    wallet: text('wallet').notNull(),
    chainId: integer('chain_id').notNull(),
    game: text('game').notNull(),
    kind: text('kind').notNull(),
    iv: text('iv').notNull(),
    ciphertext: text('ciphertext').notNull(),
    version: integer('version').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'sealed_cache_pkey',
      columns: [table.wallet, table.chainId, table.game, table.kind],
    }),
    check('sealed_cache_wallet_check', sql`${table.wallet} ~ ${sql.raw(`'${ADDRESS}'`)}`),
    check('sealed_cache_game_check', sql`${table.game} ~ ${sql.raw(`'${ADDRESS}'`)}`),
    check('sealed_cache_kind_check', sql`${table.kind} in ('handles')`),
    check(
      'sealed_cache_ciphertext_check',
      sql`length(${table.ciphertext}) <= ${sql.raw(String(MAX_CIPHERTEXT_CHARS))}`,
    ),
    ...ownRowPolicies('sealed_cache'),
  ],
).enableRLS();

/** The keep-alive heartbeat: one row, written only by `public.touch_heartbeat()`. */
export const heartbeat = pgTable(
  'heartbeat',
  {
    id: integer('id').primaryKey(),
    touchedAt: timestamp('touched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('heartbeat_single_row_check', sql`${table.id} = 1`)],
).enableRLS();
