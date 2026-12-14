import { describe, expect, it } from 'vitest';

import { acceptedKeys, isAuthorized, writeKey } from '../supabase/functions/index-events/access.ts';
import { createHandler, redact, spanMax } from '../supabase/functions/index-events/handler.ts';
import { FakeChain, FakeStore } from './fakes.ts';
import { LIVE_GAME } from './fixtures.ts';

const SECRET = 'sb_secret_default000000000000';
const OTHER_SECRET = 'sb_secret_automations0000000';
const RPC_URL = 'https://eth-sepolia.example/v2/RPCKEY123456';

function envOf(values: Record<string, string>) {
  return (name: string): string | undefined => values[name];
}

const ENV = envOf({
  SUPABASE_URL: 'https://ref.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET, automations: OTHER_SECRET }),
  SEPOLIA_RPC_URL: RPC_URL,
});

function post(headers: Record<string, string> = { apikey: SECRET }): Request {
  return new Request('https://ref.supabase.co/functions/v1/index-events', {
    method: 'POST',
    headers,
  });
}

describe('access', () => {
  it('accepts every secret key of the project and the legacy service role key', async () => {
    const env = envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET, automations: OTHER_SECRET }),
      SUPABASE_SERVICE_ROLE_KEY: 'aaa.bbb.ccc',
    });
    expect(acceptedKeys(env)).toEqual([SECRET, OTHER_SECRET, 'aaa.bbb.ccc']);
    expect(await isAuthorized(post({ apikey: OTHER_SECRET }), env)).toBe(true);
    expect(await isAuthorized(post({ Authorization: 'Bearer aaa.bbb.ccc' }), env)).toBe(true);
    expect(await isAuthorized(post({ apikey: 'sb_publishable_x' }), env)).toBe(false);
    expect(await isAuthorized(post({}), env)).toBe(false);
  });

  it('accepts nothing when no key is configured or the variable is malformed', async () => {
    expect(await isAuthorized(post(), envOf({}))).toBe(false);
    expect(await isAuthorized(post(), envOf({ SUPABASE_SECRET_KEYS: '{oops' }))).toBe(false);
  });

  it('writes with the default secret key, else the legacy key', () => {
    expect(writeKey(ENV)).toBe(SECRET);
    expect(writeKey(envOf({ SUPABASE_SERVICE_ROLE_KEY: 'aaa.bbb.ccc' }))).toBe('aaa.bbb.ccc');
    expect(writeKey(envOf({}))).toBeUndefined();
  });
});

describe('createHandler', () => {
  const games = [{ season: 'live', chainId: 11155111, game: LIVE_GAME, deployBlock: 100 }];

  it('refuses other methods and callers without a secret key', async () => {
    const handler = createHandler({ env: ENV, games });
    expect((await handler(new Request('https://x.example', { method: 'GET' }))).status).toBe(405);
    expect((await handler(post({ apikey: 'wrong' }))).status).toBe(401);
  });

  it('names missing variables, never values', async () => {
    const handler = createHandler({
      env: envOf({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) }),
      games,
    });
    const response = await handler(post());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'not configured',
      missing: ['SEPOLIA_RPC_URL', 'SUPABASE_URL'],
    });
  });

  it('runs the indexer and answers its progress', async () => {
    const store = new FakeStore();
    let usedRpc = '';
    const handler = createHandler({
      env: ENV,
      games,
      chainFor: (rpcUrl) => {
        usedRpc = rpcUrl;
        return new FakeChain(150n, []);
      },
      storeFor: () => store,
    });
    const response = await handler(post());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; caughtUp: boolean; target: string };
    expect(body).toMatchObject({ ok: true, caughtUp: true, target: '148' });
    expect(usedRpc).toBe(RPC_URL);
    expect(store.cursors.get(LIVE_GAME)?.lastBlock).toBe(148n);
  });

  it('reports a failure without the RPC URL or the key, and answers a generic error', async () => {
    const reports: string[] = [];
    const chain = new FakeChain(150n, []);
    chain.failuresLeft = 100;
    const handler = createHandler({
      env: ENV,
      games,
      chainFor: () => chain,
      storeFor: () => new FakeStore(),
      sleep: () => Promise.resolve(),
      report: (message) => reports.push(message),
    });
    const response = await handler(post());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('SECRETKEY');
    expect(reports).toHaveLength(1);
    expect(reports[0]).not.toContain('SECRETKEY');
    expect(reports[0]).not.toContain('https://');
  });
});

describe('redact and spanMax', () => {
  it('removes URLs and secrets', () => {
    expect(redact(`failed at ${RPC_URL} with ${SECRET}`, [SECRET])).toBe(
      'failed at [url] with [redacted]',
    );
  });

  it('reads a positive span or nothing', () => {
    expect(spanMax(' 10 ')).toBe(10n);
    expect(spanMax('0')).toBeUndefined();
    expect(spanMax('ten')).toBeUndefined();
    expect(spanMax(undefined)).toBeUndefined();
  });
});
