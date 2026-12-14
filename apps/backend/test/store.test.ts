import { describe, expect, it } from 'vitest';

import { RestStore, StoreError, keyHeaders } from '../supabase/functions/index-events/store.ts';
import { LIVE_GAME, SHOWCASE_GAME } from './fixtures.ts';

interface Call {
  readonly method: string;
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function recorder(answer: (call: Call) => Response = () => new Response(null, { status: 201 })) {
  const calls: Call[] = [];
  const fetcher = ((input: URL | string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);
    return Promise.resolve(answer(call));
  }) as typeof fetch;
  return { calls, fetcher };
}

const SECRET = 'sb_secret_test0000000000000000';

describe('keyHeaders', () => {
  it('sends a secret key on apikey only and a legacy JWT key on both headers', () => {
    expect(keyHeaders(SECRET)).toEqual({ apikey: SECRET });
    expect(keyHeaders('aaa.bbb.ccc')).toEqual({
      apikey: 'aaa.bbb.ccc',
      Authorization: 'Bearer aaa.bbb.ccc',
    });
  });
});

describe('RestStore', () => {
  it('reads cursors of the given games', async () => {
    const { calls, fetcher } = recorder(() =>
      Response.json([{ game: LIVE_GAME, from_block: 12328264, last_block: '12330000' }]),
    );
    const store = new RestStore({ url: 'https://ref.supabase.co/', key: SECRET, fetch: fetcher });
    const cursors = await store.readCursors(11155111, [LIVE_GAME, SHOWCASE_GAME]);
    expect(cursors.get(LIVE_GAME)).toEqual({ fromBlock: 12_328_264n, lastBlock: 12_330_000n });
    const call = calls[0];
    expect(call?.url.pathname).toBe('/rest/v1/index_cursor');
    expect(call?.url.searchParams.get('chain_id')).toBe('eq.11155111');
    expect(call?.url.searchParams.get('game')).toBe(`in.(${LIVE_GAME},${SHOWCASE_GAME})`);
    expect(call?.headers.apikey).toBe(SECRET);
  });

  it('creates cursors one block before the deployment and ignores existing ones', async () => {
    const { calls, fetcher } = recorder();
    const store = new RestStore({ url: 'https://ref.supabase.co', key: SECRET, fetch: fetcher });
    await store.createCursors(11155111, [{ game: LIVE_GAME, fromBlock: 12_328_264n }]);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.Prefer).toBe('resolution=ignore-duplicates,return=minimal');
    expect(calls[0]?.url.searchParams.get('on_conflict')).toBe('chain_id,game');
    expect(calls[0]?.body).toMatchObject([
      { chain_id: 11155111, game: LIVE_GAME, from_block: '12328264', last_block: '12328263' },
    ]);
  });

  it('upserts events in batches on the primary key', async () => {
    const { calls, fetcher } = recorder();
    const store = new RestStore({
      url: 'https://ref.supabase.co',
      key: SECRET,
      fetch: fetcher,
      batchRows: 2,
    });
    const row = {
      chain_id: 1,
      game: LIVE_GAME,
      block_number: 1,
      log_index: 0,
      tx_hash: `0x${'0'.repeat(64)}`,
      block_time: '2026-12-14T00:00:00.000Z',
      event_name: 'Paused',
      player: null,
      args: {},
    };
    await store.writeEvents([row, { ...row, log_index: 1 }, { ...row, log_index: 2 }]);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url.searchParams.get('on_conflict')).toBe(
      'chain_id,game,block_number,log_index',
    );
    expect(calls[0]?.headers.Prefer).toBe('resolution=merge-duplicates,return=minimal');
  });

  it('moves cursors forward only', async () => {
    const { calls, fetcher } = recorder(() => new Response(null, { status: 204 }));
    const store = new RestStore({ url: 'https://ref.supabase.co', key: SECRET, fetch: fetcher });
    await store.advanceCursors(11155111, [LIVE_GAME], 12_330_100n);
    expect(calls[0]?.method).toBe('PATCH');
    expect(calls[0]?.url.searchParams.get('last_block')).toBe('lt.12330100');
    expect(calls[0]?.body).toMatchObject({ last_block: '12330100' });
  });

  it('checks the cron token through the service role function, the token in the body', async () => {
    const token = 'c3'.repeat(32);
    const { calls, fetcher } = recorder((call) =>
      Response.json((call.body as { token: string }).token === token),
    );
    const store = new RestStore({ url: 'https://ref.supabase.co', key: SECRET, fetch: fetcher });
    expect(await store.tokenMatches(token)).toBe(true);
    expect(await store.tokenMatches('other')).toBe(false);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url.pathname).toBe('/rest/v1/rpc/index_events_token_matches');
    expect(calls[0]?.url.search).toBe('');
    expect(calls[0]?.headers.apikey).toBe(SECRET);
    expect(calls[0]?.body).toEqual({ token });
  });

  it('rejects a token check that answers no boolean or no JSON', async () => {
    for (const body of ['"true"', 'null', '[true]', 'not json']) {
      const { fetcher } = recorder(() => new Response(body, { status: 200 }));
      const store = new RestStore({ url: 'https://ref.supabase.co', key: SECRET, fetch: fetcher });
      await expect(store.tokenMatches('t')).rejects.toThrow(StoreError);
    }
  });

  it('reports a failed request without the key', async () => {
    const { fetcher } = recorder(
      () => new Response('{"message":"violates check"}', { status: 400 }),
    );
    const store = new RestStore({ url: 'https://ref.supabase.co', key: SECRET, fetch: fetcher });
    const failure = store.advanceCursors(11155111, [LIVE_GAME], 1n);
    await expect(failure).rejects.toThrow(StoreError);
    await expect(failure).rejects.not.toThrow(SECRET);
    await expect(store.readCursors(1, ['not-an-address'])).rejects.toThrow(/malformed/);
  });
});
