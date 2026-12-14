import { describe, expect, it } from 'vitest';

import {
  CRON_TOKEN_HEADER,
  acceptedKeys,
  isAuthorized,
  presentedCronToken,
  writeKey,
} from '../supabase/functions/index-events/access.ts';
import {
  PUBLIC_RPC_SPAN_MAX,
  PUBLIC_SEPOLIA_RPC_URL,
  createHandler,
  redact,
  spanMax,
} from '../supabase/functions/index-events/handler.ts';
import { RestStore } from '../supabase/functions/index-events/store.ts';
import { FakeChain, FakeStore } from './fakes.ts';
import { LIVE_GAME } from './fixtures.ts';

const SECRET = 'sb_secret_default000000000000';
const OTHER_SECRET = 'sb_secret_automations0000000';
const RPC_URL = 'https://eth-sepolia.example/v2/RPCKEY123456';
const TOKEN = 'a1'.repeat(32);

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

  it('accepts a cron token only when the check confirms it', async () => {
    const env = envOf({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) });
    const checked: string[] = [];
    const check = (token: string) => {
      checked.push(token);
      return Promise.resolve(token === TOKEN);
    };
    expect(await isAuthorized(post({ [CRON_TOKEN_HEADER]: TOKEN }), env, check)).toBe(true);
    expect(await isAuthorized(post({ [CRON_TOKEN_HEADER]: 'wrong' }), env, check)).toBe(false);
    expect(await isAuthorized(post({ [CRON_TOKEN_HEADER]: TOKEN }), env)).toBe(false);
    const failing = () => Promise.reject(new Error('down'));
    expect(await isAuthorized(post({ [CRON_TOKEN_HEADER]: TOKEN }), env, failing)).toBe(false);
    // A secret key needs no database check.
    expect(await isAuthorized(post({ apikey: SECRET }), env, check)).toBe(true);
    expect(checked).toEqual([TOKEN, 'wrong']);
  });

  it('reads the cron token from its own header, of a sane length', () => {
    expect(presentedCronToken(post({ [CRON_TOKEN_HEADER]: ` ${TOKEN} ` }))).toBe(TOKEN);
    expect(presentedCronToken(post({ [CRON_TOKEN_HEADER]: 'x'.repeat(257) }))).toBeUndefined();
    expect(presentedCronToken(post({ apikey: TOKEN }))).toBeUndefined();
    expect(presentedCronToken(post({}))).toBeUndefined();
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

  describe('the cron token', () => {
    function indexing(
      tokenCheckFor: (url: string, key: string) => (token: string) => Promise<boolean>,
    ) {
      const reports: string[] = [];
      const store = new FakeStore();
      const handler = createHandler({
        env: ENV,
        games,
        chainFor: () => new FakeChain(150n, []),
        storeFor: () => store,
        tokenCheckFor,
        report: (message) => reports.push(message),
      });
      return { handler, reports, store };
    }

    it('accepts a secret key without asking the database', async () => {
      let asked = 0;
      const { handler } = indexing(() => () => {
        asked += 1;
        return Promise.resolve(false);
      });
      expect((await handler(post({ apikey: SECRET }))).status).toBe(200);
      expect(asked).toBe(0);
    });

    it('accepts the token the database confirms, asked with the write key', async () => {
      const asked: { url: string; key: string; token: string }[] = [];
      const { handler, store } = indexing((url, key) => (token) => {
        asked.push({ url, key, token });
        return Promise.resolve(token === TOKEN);
      });
      expect((await handler(post({ [CRON_TOKEN_HEADER]: TOKEN }))).status).toBe(200);
      expect(asked).toEqual([{ url: 'https://ref.supabase.co', key: SECRET, token: TOKEN }]);
      expect(store.cursors.get(LIVE_GAME)?.lastBlock).toBe(148n);
    });

    it('refuses a wrong token, a request without one, and a token next to a wrong key', async () => {
      const { handler, store } = indexing(() => (token) => Promise.resolve(token === TOKEN));
      for (const headers of [
        { [CRON_TOKEN_HEADER]: 'b2'.repeat(32) },
        {},
        { apikey: 'wrong', [CRON_TOKEN_HEADER]: 'b2'.repeat(32) },
      ]) {
        const response = await handler(post(headers));
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }
      expect(store.log).toEqual([]);
    });

    it('answers 401 when the check fails, and reports it without the token or the key', async () => {
      const fetcher = (() =>
        Promise.resolve(
          new Response(`{"message":"no function for ${TOKEN} with ${SECRET}"}`, { status: 404 }),
        )) as typeof fetch;
      const { handler, reports, store } = indexing((url, key) => {
        const rest = new RestStore({ url, key, fetch: fetcher });
        return (token) => rest.tokenMatches(token);
      });
      const response = await handler(post({ [CRON_TOKEN_HEADER]: TOKEN }));
      expect(response.status).toBe(401);
      expect(await response.text()).toBe('{"error":"unauthorized"}');
      expect(store.log).toEqual([]);
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('token check failed: StoreError');
      expect(reports[0]).not.toContain(TOKEN);
      expect(reports[0]).not.toContain(SECRET);
    });

    it('answers 401 when the check rejects or never answers in time', async () => {
      const { handler } = indexing(() => () => Promise.reject(new Error('timed out')));
      expect((await handler(post({ [CRON_TOKEN_HEADER]: TOKEN }))).status).toBe(401);
      const slow = (_input: URL | string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation timed out.', 'TimeoutError'));
          });
        });
      const timed = indexing((url, key) => {
        const rest = new RestStore({ url, key, fetch: slow as typeof fetch, timeoutMs: 20 });
        return (token) => rest.tokenMatches(token);
      });
      expect((await timed.handler(post({ [CRON_TOKEN_HEADER]: TOKEN }))).status).toBe(401);
      expect(timed.reports[0]).toContain('did not complete (TimeoutError)');
    });

    it('accepts no token when the project URL is missing', async () => {
      let asked = 0;
      const handler = createHandler({
        env: envOf({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) }),
        games,
        tokenCheckFor: () => () => {
          asked += 1;
          return Promise.resolve(true);
        },
      });
      expect((await handler(post({ [CRON_TOKEN_HEADER]: TOKEN }))).status).toBe(401);
      expect(asked).toBe(0);
    });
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
      missing: ['SUPABASE_URL'],
    });
  });

  describe('without function secrets', () => {
    const NO_SECRETS = {
      SUPABASE_URL: 'https://ref.supabase.co',
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }),
    };

    function run(values: Record<string, string>) {
      const chain = new FakeChain(150n, []);
      let usedRpc = '';
      const handler = createHandler({
        env: envOf(values),
        games,
        chainFor: (rpcUrl) => {
          usedRpc = rpcUrl;
          return chain;
        },
        storeFor: () => new FakeStore(),
      });
      return { chain, handler, rpc: () => usedRpc };
    }

    it('reads from the public Sepolia endpoint in pages of at most PUBLIC_RPC_SPAN_MAX blocks', async () => {
      expect(PUBLIC_SEPOLIA_RPC_URL).toMatch(/^https:\/\//);
      expect(PUBLIC_RPC_SPAN_MAX).toBe(1_000n);
      for (const rpc of [undefined, '', '  ']) {
        const {
          chain,
          handler,
          rpc: used,
        } = run(rpc === undefined ? NO_SECRETS : { ...NO_SECRETS, SEPOLIA_RPC_URL: rpc });
        const response = await handler(post());
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ ok: true, caughtUp: true });
        expect(used()).toBe(PUBLIC_SEPOLIA_RPC_URL);
        expect(chain.requests.length).toBeGreaterThan(0);
        for (const request of chain.requests) {
          expect(request.toBlock - request.fromBlock + 1n).toBeLessThanOrEqual(PUBLIC_RPC_SPAN_MAX);
        }
      }
    });

    it('still takes SEPOLIA_RPC_URL and INDEX_LOG_SPAN_MAX when they are set', async () => {
      const custom = run({ ...NO_SECRETS, SEPOLIA_RPC_URL: ` ${RPC_URL} ` });
      expect((await custom.handler(post())).status).toBe(200);
      expect(custom.rpc()).toBe(RPC_URL);
      // A configured endpoint learns its page size: pages grow past 10 blocks.
      expect(
        custom.chain.requests.some((request) => request.toBlock - request.fromBlock + 1n > 10n),
      ).toBe(true);

      const capped = run({ ...NO_SECRETS, INDEX_LOG_SPAN_MAX: '5' });
      expect((await capped.handler(post())).status).toBe(200);
      expect(capped.rpc()).toBe(PUBLIC_SEPOLIA_RPC_URL);
      for (const request of capped.chain.requests) {
        expect(request.toBlock - request.fromBlock + 1n).toBeLessThanOrEqual(5n);
      }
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
