import type { SupabaseClient } from '@supabase/supabase-js';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  CloudError,
  SEALED_KIND,
  prefRowsOf,
  sealedRowOf,
  supabaseBackend,
  walletOfUser,
} from './backend.ts';

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const LOWER = WALLET.toLowerCase() as Hex;
const GAME = '0x00000000000000000000000000000000000000aa';

describe('walletOfUser', () => {
  it('reads the address of a Web3 user from its claims, its subject, or its identity', () => {
    expect(walletOfUser({ user_metadata: { custom_claims: { address: WALLET } } })).toBe(LOWER);
    expect(walletOfUser({ user_metadata: { sub: `web3:ethereum:${WALLET}` } })).toBe(LOWER);
    expect(
      walletOfUser({ user_metadata: {}, identities: [{ identity_data: { address: WALLET } }] }),
    ).toBe(LOWER);
    expect(walletOfUser({ user_metadata: { address: 'nope' } })).toBeUndefined();
    expect(walletOfUser(null)).toBeUndefined();
  });
});

describe('prefRowsOf and sealedRowOf', () => {
  it('keeps well formed rows at the asked places only', () => {
    const rows = prefRowsOf(
      [
        { kind: 'settings', chain_id: 0, game: '', data: { master: 1 }, updated_at: '2026-12-14' },
        { kind: 'wildlife', chain_id: 1, game: GAME, data: [], updated_at: '2026-12-14' },
        { kind: 'unknown', chain_id: 0, game: '', data: 1 },
        'junk',
      ],
      [{ chainId: 0, game: '' }],
    );
    expect(rows).toEqual([
      { kind: 'settings', chainId: 0, game: '', data: { master: 1 }, updatedAt: '2026-12-14' },
    ]);
    expect(prefRowsOf(null, [])).toEqual([]);
    expect(sealedRowOf({ iv: 'a', ciphertext: 'b', version: 1 })).toEqual({
      iv: 'a',
      ciphertext: 'b',
      version: 1,
    });
    expect(sealedRowOf({ iv: 'a' })).toBeUndefined();
  });
});

/** A query builder that records its calls and answers `result`. */
function query(result: { data: unknown; error: unknown }) {
  const calls: [string, unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'upsert', 'maybeSingle']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return { builder, calls };
}

function fakeClient(options: {
  signIn?: { data: unknown; error: unknown };
  table?: { data: unknown; error: unknown };
}) {
  const table = query(options.table ?? { data: null, error: null });
  const signInWithWeb3 = vi.fn(() =>
    Promise.resolve(options.signIn ?? { data: { user: null, session: null }, error: null }),
  );
  const from = vi.fn(() => table.builder);
  const client = { auth: { signInWithWeb3 }, from } as unknown as SupabaseClient;
  return { client, signInWithWeb3, from, calls: table.calls };
}

describe('supabaseBackend', () => {
  it('signs in with the message and signature form of signInWithWeb3', async () => {
    const fake = fakeClient({
      signIn: {
        data: { user: { user_metadata: { custom_claims: { address: WALLET } } }, session: {} },
        error: null,
      },
    });
    const wallet = await supabaseBackend(fake.client).signIn('message', '0xabc');
    expect(fake.signInWithWeb3).toHaveBeenCalledWith({
      chain: 'ethereum',
      message: 'message',
      signature: '0xabc',
    });
    expect(wallet).toBe(LOWER);
  });

  it('fails with a CloudError that does not repeat the server', async () => {
    const fake = fakeClient({
      signIn: { data: { user: null, session: null }, error: { message: 'secret detail' } },
    });
    const error = await supabaseBackend(fake.client)
      .signIn('message', '0xabc')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudError);
    expect(String(error)).not.toContain('secret detail');
    expect(String(error)).not.toContain('0xabc');
  });

  it('reads the prefs of the wallet at the places, in lower case', async () => {
    const fake = fakeClient({
      table: {
        data: [{ kind: 'tutorial', chain_id: 5, game: GAME, data: [5], updated_at: 'x' }],
        error: null,
      },
    });
    const rows = await supabaseBackend(fake.client).readPrefs(WALLET, [
      { chainId: 0, game: '' },
      { chainId: 5, game: GAME },
    ]);
    expect(fake.from).toHaveBeenCalledWith('player_prefs');
    expect(fake.calls).toContainEqual(['eq', ['wallet', LOWER]]);
    expect(fake.calls).toContainEqual(['in', ['chain_id', [0, 5]]]);
    expect(rows).toHaveLength(1);
  });

  it('upserts prefs and the sealed row on their primary keys', async () => {
    const fake = fakeClient({ table: { data: null, error: null } });
    const backend = supabaseBackend(fake.client);
    await backend.writePrefs(WALLET, [
      { kind: 'wildlife', chainId: 5, game: GAME, data: ['duck'], updatedAt: 'now' },
    ]);
    await backend.writeSealed(
      WALLET,
      { chainId: 5, game: GAME },
      {
        iv: 'iv',
        ciphertext: 'ct',
        version: 1,
      },
    );
    const upserts = fake.calls.filter(([method]) => method === 'upsert');
    expect(upserts[0]?.[1]).toEqual([
      [
        {
          wallet: LOWER,
          chain_id: 5,
          game: GAME,
          kind: 'wildlife',
          data: ['duck'],
          updated_at: 'now',
        },
      ],
      { onConflict: 'wallet,chain_id,game,kind' },
    ]);
    expect(upserts[1]?.[1][0]).toMatchObject({
      wallet: LOWER,
      chain_id: 5,
      game: GAME,
      kind: SEALED_KIND,
      iv: 'iv',
      ciphertext: 'ct',
      version: 1,
    });
  });
});
