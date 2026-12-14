// @vitest-environment node
import { describe, expect, it } from 'vitest';

import handler, {
  handleKeepalive,
  keyHeaders,
  supabaseTarget,
  touchHeartbeat,
} from '../api/keepalive.ts';

/**
 * The keep-alive Vercel Function (`api/keepalive.ts`). Its tests live outside `api/` because
 * Vercel turns every file of that folder into a function.
 */

const URL_VALUE = 'https://project-ref.supabase.example';
const KEY = 'sb_publishable_test000000000000';

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return respond();
  }) as typeof fetch;
  return { calls, fetcher };
}

const get = (headers: Record<string, string> = {}) =>
  new Request('https://deep-pull.example/api/keepalive', { method: 'GET', headers });

describe('supabaseTarget', () => {
  it('prefers the server names and falls back to the client names', () => {
    expect(supabaseTarget({ SUPABASE_URL: `${URL_VALUE}/`, SUPABASE_PUBLISHABLE: KEY })).toEqual({
      url: URL_VALUE,
      key: KEY,
    });
    expect(
      supabaseTarget({ VITE_SUPABASE_URL: URL_VALUE, VITE_SUPABASE_PUBLISHABLE: ` ${KEY} ` }),
    ).toEqual({ url: URL_VALUE, key: KEY });
    expect(supabaseTarget({ SUPABASE_URL: URL_VALUE })).toBeUndefined();
    expect(
      supabaseTarget({ SUPABASE_URL: 'http://plain.example', SUPABASE_PUBLISHABLE: KEY }),
    ).toBe(undefined);
  });
});

describe('touchHeartbeat', () => {
  it('posts to the RPC endpoint of touch_heartbeat with the publishable key', async () => {
    const { calls, fetcher } = fakeFetch(() => new Response(null, { status: 204 }));
    expect(await touchHeartbeat({ url: URL_VALUE, key: KEY }, fetcher)).toBe(true);
    expect(calls[0]?.url).toBe(`${URL_VALUE}/rest/v1/rpc/touch_heartbeat`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.headers).toEqual({ apikey: KEY, 'Content-Type': 'application/json' });
  });

  it('is false on an error answer, a network failure, or a timeout', async () => {
    const target = { url: URL_VALUE, key: KEY };
    expect(
      await touchHeartbeat(target, fakeFetch(() => new Response('', { status: 500 })).fetcher),
    ).toBe(false);
    expect(
      await touchHeartbeat(target, fakeFetch(() => Promise.reject(new Error('offline'))).fetcher),
    ).toBe(false);
    const hanging = (async (_input: URL | RequestInfo, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      })) as typeof fetch;
    expect(await touchHeartbeat(target, hanging, 20)).toBe(false);
  });

  it('sends a legacy JWT key on both headers', () => {
    expect(keyHeaders('aaa.bbb.ccc')).toEqual({
      apikey: 'aaa.bbb.ccc',
      Authorization: 'Bearer aaa.bbb.ccc',
    });
  });
});

describe('handleKeepalive', () => {
  const env = { SUPABASE_URL: URL_VALUE, SUPABASE_PUBLISHABLE: KEY };

  it('answers 200 after the heartbeat and 503 when it failed or nothing is configured', async () => {
    const ok = fakeFetch(() => new Response(null, { status: 204 }));
    const response = await handleKeepalive(get(), env, ok.fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    const failing = fakeFetch(() => new Response('{"message":"secret detail"}', { status: 500 }));
    const failed = await handleKeepalive(get(), env, failing.fetcher);
    expect(failed.status).toBe(503);
    expect(await failed.text()).toBe('{"ok":false}');

    const unset = fakeFetch(() => new Response(null, { status: 204 }));
    expect((await handleKeepalive(get(), {}, unset.fetcher)).status).toBe(503);
    expect(unset.calls).toHaveLength(0);
  });

  it('serves only the cron request when CRON_SECRET is set, and GET only', async () => {
    const ok = fakeFetch(() => new Response(null, { status: 204 }));
    const guarded = { ...env, CRON_SECRET: 'a-long-random-secret' };
    expect((await handleKeepalive(get(), guarded, ok.fetcher)).status).toBe(401);
    expect(
      (
        await handleKeepalive(
          get({ Authorization: 'Bearer a-long-random-secret' }),
          guarded,
          ok.fetcher,
        )
      ).status,
    ).toBe(200);
    const post = new Request('https://deep-pull.example/api/keepalive', { method: 'POST' });
    expect((await handleKeepalive(post, env, ok.fetcher)).status).toBe(405);
  });

  it('exports the fetch Web Standard handler Vercel calls', () => {
    expect(typeof handler.fetch).toBe('function');
  });
});
