import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The migrations of `drizzle/`, applied by Drizzle's own migrator to PGlite (Postgres compiled
 * to WebAssembly, in process). PGlite is not Supabase: the Supabase parts the migrations rely on
 * are stood in for by the smallest shims that behave alike (the anon, authenticated, and
 * service_role roles, `auth.identities` and `auth.uid()`, the `supabase_realtime` publication,
 * and `cron.schedule`, `net.http_post`, `vault.secrets`, `vault.decrypted_secrets`,
 * `vault.create_secret`). PGlite has no pg_cron or pg_net, so only their `create extension`
 * statements are left out of the copy applied here; pgcrypto is PGlite's own build of it.
 * This checks the SQL and the row level security for real, but it is not a run against a
 * Supabase project: docs/runbooks/supabase.md has the checks for that.
 */

const MIGRATIONS = path.join(import.meta.dirname, '..', 'drizzle');

const SUPABASE_SHIMS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  -- Supabase's default privileges grant every new public table and function to these roles.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;

  create schema auth;
  create table auth.identities (
    id uuid primary key default gen_random_uuid(),
    provider_id text not null,
    user_id uuid not null,
    identity_data jsonb not null default '{}',
    provider text not null,
    created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;

  create publication supabase_realtime;

  create schema extensions;
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
  create table cron.job_run_details (jobid bigint, end_time timestamptz);
  create function cron.schedule(text, text, text) returns bigint language sql as $$
    insert into cron.job (jobname, schedule, command) values ($1, $2, $3)
    on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
    returning jobid
  $$;
  create schema net;
  create table net.requests (id bigserial primary key, url text, headers jsonb, body jsonb, timeout_ms int);
  create function net.http_post(
    url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
    timeout_milliseconds int default 2000
  ) returns bigint language sql as $$
    insert into net.requests (url, headers, body, timeout_ms) values ($1, $4, $2, $5) returning id
  $$;
  create schema vault;
  create table vault.secrets (
    id uuid primary key default gen_random_uuid(),
    name text unique,
    description text not null default '',
    secret text not null
  );
  create view vault.decrypted_secrets as
    select id, name, description, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(
    new_secret text, new_name text default null, new_description text default '',
    new_key_id uuid default null
  ) returns uuid language sql as $$
    insert into vault.secrets (name, description, secret) values ($2, $3, $1) returning id
  $$;
`;

const USER_A = '00000000-0000-4000-8000-00000000000a';
const USER_B = '00000000-0000-4000-8000-00000000000b';
const USER_TWO_WALLETS = '00000000-0000-4000-8000-00000000000c';
const WALLET_A = '0xabcdef0123456789abcdef0123456789abcdef01';
const WALLET_B = '0x2222222222222222222222222222222222222222';
const GAME = '0x3bc724efab80c13befdf5a425ca20c4d54b42350';
const TOKEN_SECRET = 'deeppull_index_events_token';
const TOKEN_MIGRATION = '0004_index_events_cron_token.sql';

let db: PGlite;
let workDir: string;

/** The cron token in the Vault stand-in, and how many secrets carry its name. */
async function cronTokens(): Promise<string[]> {
  const rows = await db.query<{ secret: string }>(
    `select secret from vault.secrets where name = '${TOKEN_SECRET}'`,
  );
  return rows.rows.map((row) => row.secret);
}

async function journalTags(): Promise<string[]> {
  const journal = JSON.parse(
    await readFile(path.join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
  ) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((entry) => entry.tag);
}

async function allSql(): Promise<string> {
  const tags = await journalTags();
  const parts = await Promise.all(
    tags.map((tag) => readFile(path.join(MIGRATIONS, `${tag}.sql`), 'utf8')),
  );
  return parts.join('\n');
}

/** Runs `statement` as `role`, signed in as `user` when given. */
async function as<T>(role: string, user: string | undefined, statement: string): Promise<T[]> {
  await db.exec(
    `select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role ${role};`,
  );
  try {
    const result = await db.query<T>(statement);
    return result.rows;
  } finally {
    await db.exec('reset role;');
  }
}

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), 'deeppull-migrations-'));
  const copy = path.join(workDir, 'drizzle');
  await cp(MIGRATIONS, copy, { recursive: true });
  for (const file of await readdir(copy)) {
    if (!file.endsWith('.sql')) continue;
    const text = await readFile(path.join(copy, file), 'utf8');
    await writeFile(
      path.join(copy, file),
      text.replace(/^create extension if not exists (?:pg_cron|pg_net)\b[^;]*;/gim, 'select 1;'),
    );
  }
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_SHIMS);
  await migrate(drizzle({ client: db }), { migrationsFolder: copy, migrationsSchema: 'drizzle' });

  await db.exec(`
    insert into auth.identities (provider_id, user_id, provider) values
      ('web3:ethereum:0xAbCdEf0123456789aBcDeF0123456789AbCdEf01', '${USER_A}', 'web3'),
      ('web3:ethereum:${WALLET_B}', '${USER_B}', 'web3'),
      ('web3:ethereum:0x3333333333333333333333333333333333333333', '${USER_TWO_WALLETS}', 'web3'),
      ('web3:ethereum:0x4444444444444444444444444444444444444444', '${USER_TWO_WALLETS}', 'web3'),
      ('someone@example.com', '${USER_B}', 'email');
    insert into public.player_prefs (wallet, chain_id, game, kind, data)
      values ('${WALLET_B}', 0, '', 'settings', '{"volume": 1}');
  `);
}, 120_000);

afterAll(async () => {
  await db.close();
  await rm(workDir, { recursive: true, force: true });
});

describe('the migration files', () => {
  it('run in the journal order, the custom SQL around the generated tables', async () => {
    expect(await journalTags()).toEqual([
      '0000_helper_functions',
      '0001_helper_tables',
      '0002_helper_access',
      '0003_index_events_schedule',
      '0004_index_events_cron_token',
    ]);
  });

  it('hold every table, index, policy, and function of ADR 0024', async () => {
    const sql = await allSql();
    for (const table of [
      'game_events',
      'index_cursor',
      'player_prefs',
      'sealed_cache',
      'heartbeat',
    ]) {
      expect(sql).toContain(`CREATE TABLE "${table}"`);
      expect(sql).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    }
    expect(sql).toContain(
      '"game_events_event_idx" ON "game_events" USING btree ("chain_id","game","event_name","block_number")',
    );
    expect(sql).toContain(
      '"game_events_player_idx" ON "game_events" USING btree ("chain_id","game","player","block_number")',
    );
    for (const table of ['player_prefs', 'sealed_cache']) {
      for (const action of ['select', 'insert', 'update', 'delete']) {
        expect(sql).toContain(`CREATE POLICY "${table}_${action}_own"`);
      }
    }
    expect(sql).toContain('create or replace function public.request_wallet()');
    expect(sql).toContain('create or replace function public.touch_heartbeat()');
    expect(sql).toContain('alter publication supabase_realtime add table public.game_events');
    expect(sql).toContain("'deeppull-index-events'");
    expect(sql).toContain(
      'create or replace function public.index_events_token_matches(token text)',
    );
    // No key or URL of a project is ever written into a migration.
    expect(sql).not.toMatch(
      /sb_(?:secret|publishable)_\w{8,}|eyJ[\w-]{10,}\.|https:\/\/[a-z0-9]{20}\.supabase\.co/,
    );
  });
});

describe('the applied schema', () => {
  it('reads the wallet from the Web3 identity, lowercase, and nothing else', async () => {
    const read = (user: string | undefined) =>
      as<{ wallet: string | null }>(
        'authenticated',
        user,
        'select public.request_wallet() as wallet',
      );
    expect((await read(USER_A))[0]?.wallet).toBe(WALLET_A);
    expect((await read(USER_B))[0]?.wallet).toBe(WALLET_B);
    expect((await read(USER_TWO_WALLETS))[0]?.wallet).toBeNull();
    expect((await read(undefined))[0]?.wallet).toBeNull();
  });

  it('gives a signed in wallet its own preference rows only', async () => {
    await as(
      'authenticated',
      USER_A,
      `
      insert into public.player_prefs (wallet, chain_id, game, kind, data)
      values ('${WALLET_A}', 11155111, '${GAME}', 'tutorial', '{"step": 3}')`,
    );
    const own = await as<{ wallet: string }>(
      'authenticated',
      USER_A,
      'select wallet from public.player_prefs',
    );
    expect(own.map((row) => row.wallet)).toEqual([WALLET_A]);
    await expect(
      as(
        'authenticated',
        USER_A,
        `
        insert into public.player_prefs (wallet, chain_id, game, kind, data)
        values ('${WALLET_B}', 0, '', 'settings', '{}')`,
      ),
    ).rejects.toThrow(/row-level security/);
    const updated = await as<{ wallet: string }>(
      'authenticated',
      USER_A,
      `update public.player_prefs set data = '{}' where wallet = '${WALLET_B}' returning wallet`,
    );
    expect(updated).toEqual([]);
    const deleted = await as<{ wallet: string }>(
      'authenticated',
      USER_A,
      `delete from public.player_prefs where wallet = '${WALLET_B}' returning wallet`,
    );
    expect(deleted).toEqual([]);
    await expect(as('authenticated', USER_A, 'truncate public.player_prefs')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('keeps the sealed cache private to its wallet and anon out of both private tables', async () => {
    await as(
      'authenticated',
      USER_B,
      `
      insert into public.sealed_cache (wallet, chain_id, game, kind, iv, ciphertext, version)
      values ('${WALLET_B}', 11155111, '${GAME}', 'handles', 'aXY=', 'Y2lwaGVy', 1)`,
    );
    expect(await as('authenticated', USER_A, 'select * from public.sealed_cache')).toEqual([]);
    expect(
      await as('authenticated', USER_B, 'select wallet from public.sealed_cache'),
    ).toHaveLength(1);
    await expect(as('anon', undefined, 'select * from public.sealed_cache')).rejects.toThrow(
      /permission denied/,
    );
    await expect(as('anon', undefined, 'select * from public.player_prefs')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('refuses malformed rows', async () => {
    const insert = (values: string) =>
      db.query(
        `insert into public.player_prefs (wallet, chain_id, game, kind, data) values (${values})`,
      );
    await expect(
      insert(`'${WALLET_A.toUpperCase().replace('0X', '0x')}', 0, '', 'settings', '{}'`),
    ).rejects.toThrow(/wallet_check/);
    await expect(insert(`'${WALLET_A}', 0, '', 'secrets', '{}'`)).rejects.toThrow(/kind_check/);
    await expect(insert(`'${WALLET_A}', 0, '${GAME}', 'settings', '{}'`)).rejects.toThrow(
      /scope_check/,
    );
    await expect(insert(`'${WALLET_A}', 11155111, '', 'settings', '{}'`)).rejects.toThrow(
      /scope_check/,
    );
  });

  it('lets everyone read the index and nobody but the service role write it', async () => {
    await db.exec(`
      insert into public.index_cursor (chain_id, game, from_block, last_block)
      values (11155111, '${GAME}', 100, 99);
      insert into public.game_events (chain_id, game, block_number, log_index, tx_hash, block_time, event_name, player, args)
      values (11155111, '${GAME}', 100, 0, '0x${'1'.repeat(64)}', now(), 'Paused', null, '{}');`);
    expect(await as('anon', undefined, 'select * from public.game_events')).toHaveLength(1);
    expect(await as('authenticated', USER_A, 'select * from public.index_cursor')).toHaveLength(1);
    await expect(
      as('anon', undefined, `update public.index_cursor set last_block = 1000`),
    ).rejects.toThrow(/permission denied/);
    await expect(as('authenticated', USER_A, `delete from public.game_events`)).rejects.toThrow(
      /permission denied/,
    );
    expect(
      await as(
        'service_role',
        undefined,
        `update public.index_cursor set last_block = 150 returning last_block`,
      ),
    ).toHaveLength(1);
  });

  it('lets anon bump the heartbeat through the function only', async () => {
    await as('anon', undefined, 'select public.touch_heartbeat()');
    await as('anon', undefined, 'select public.touch_heartbeat()');
    expect((await db.query('select id from public.heartbeat')).rows).toEqual([{ id: 1 }]);
    await expect(as('anon', undefined, 'select * from public.heartbeat')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('publishes game_events to realtime', async () => {
    const rows = await db.query<{ tablename: string }>(
      "select tablename from pg_publication_tables where pubname = 'supabase_realtime'",
    );
    expect(rows.rows.map((row) => row.tablename)).toEqual(['game_events']);
  });

  it('creates the cron token in Vault once, from random bytes', async () => {
    const [token] = await cronTokens();
    expect(await cronTokens()).toHaveLength(1);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    // Running the migration again keeps the token the job and the function already share.
    await db.exec(await readFile(path.join(workDir, 'drizzle', TOKEN_MIGRATION), 'utf8'));
    expect(await cronTokens()).toEqual([token]);
  });

  it('tells the service role whether a cron token is right, and nobody else', async () => {
    const [token] = await cronTokens();
    const matches = async (role: string, argument: string) =>
      (
        await as<{ matches: boolean }>(
          role,
          undefined,
          `select public.index_events_token_matches(${argument}) as matches`,
        )
      )[0]?.matches;
    expect(await matches('service_role', `'${token ?? ''}'`)).toBe(true);
    expect(await matches('service_role', `'${'0'.repeat(64)}'`)).toBe(false);
    expect(await matches('service_role', `'${token ?? ''} '`)).toBe(false);
    expect(await matches('service_role', "''")).toBe(false);
    expect(await matches('service_role', 'null')).toBe(false);
    for (const role of ['anon', 'authenticated']) {
      await expect(matches(role, `'${token ?? ''}'`)).rejects.toThrow(/permission denied/);
    }
  });

  it('schedules the indexer, which waits for the project URL and sends only the cron token', async () => {
    const jobs = await db.query<{ jobname: string; schedule: string; command: string }>(
      'select jobname, schedule, command from cron.job order by jobname',
    );
    expect(jobs.rows.map((job) => [job.jobname, job.schedule])).toEqual([
      ['deeppull-cron-history-cleanup', '17 3 * * *'],
      ['deeppull-index-events', '30 seconds'],
    ]);
    const command = jobs.rows.find((job) => job.jobname === 'deeppull-index-events')?.command ?? '';

    // The token exists from the migration; without the project URL the job still does nothing.
    expect(await cronTokens()).toHaveLength(1);
    expect((await db.query<{ id: number | null }>(`${command} as id`)).rows[0]?.id).toBeNull();
    expect((await db.query('select id from net.requests')).rows).toEqual([]);

    // A secret key left in Vault by the old setup is never sent.
    await db.exec(`
      select vault.create_secret('https://project-ref.example/', 'deeppull_project_url');
      select vault.create_secret('sb_secret_old_key_never_sent', 'deeppull_index_events_key');`);
    await db.query(command);
    const [token] = await cronTokens();
    const requests = await db.query<{
      url: string;
      headers: Record<string, string>;
      timeout_ms: number;
    }>('select url, headers, timeout_ms from net.requests');
    expect(requests.rows).toEqual([
      {
        url: 'https://project-ref.example/functions/v1/index-events',
        headers: { 'Content-Type': 'application/json', 'x-deeppull-cron-token': token },
        timeout_ms: 30_000,
      },
    ]);
    expect(JSON.stringify(requests.rows)).not.toContain('sb_secret_');
    await expect(
      as('anon', undefined, 'select deeppull_private.invoke_index_events()'),
    ).rejects.toThrow(/permission denied/);
  });
});
