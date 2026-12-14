import type { SupabaseClient } from '@supabase/supabase-js';
import type { Hex } from 'viem';

import type { SealedBlob } from './sealed-crypto.ts';

/**
 * What the sync needs from the Supabase project (docs/adr/0024-hybrid-supabase.md), behind one
 * small interface so the sign-in, prefs sync, and sealed cache are tested without a network.
 * Row level security lets a signed in wallet read and write its own rows only
 * (`wallet = public.request_wallet()`). Errors are `CloudError`: their messages say which step
 * failed and never repeat what the server or the wallet answered.
 */

/** The kinds of `player_prefs`. */
export type PrefKind = 'settings' | 'tutorial' | 'travel_posts' | 'wildlife';

export const PREF_KINDS = [
  'settings',
  'tutorial',
  'travel_posts',
  'wildlife',
] as const satisfies readonly PrefKind[];

/** Where a pref row lives: device-wide settings use chain 0 and game ''. */
export interface PrefPlace {
  readonly chainId: number;
  /** The game contract, lower case, or '' for device-wide rows. */
  readonly game: string;
}

/** The place of device-wide settings. */
export const DEVICE_PLACE: PrefPlace = { chainId: 0, game: '' };

/** One row of `player_prefs` of the signed in wallet. */
export interface PrefRow extends PrefPlace {
  readonly kind: PrefKind;
  readonly data: unknown;
  /** ISO 8601. */
  readonly updatedAt: string;
}

/** The sealed cache row of an owner. */
export interface SealedRow extends SealedBlob {
  readonly version: number;
}

/** A failed step of the sync. The message never holds what the server answered. */
export class CloudError extends Error {
  override readonly name = 'CloudError';
  readonly step: string;

  constructor(step: string) {
    super(`The sync could not ${step}.`);
    this.step = step;
  }
}

export interface CloudBackend {
  /**
   * Signs in with a signed EIP-4361 message. Resolves the wallet of the new session, lower case,
   * or undefined when the session does not name it.
   */
  readonly signIn: (message: string, signature: Hex) => Promise<Hex | undefined>;
  /** Ends the auth session of this browser. */
  readonly signOut: () => Promise<void>;
  /** The wallet of the stored auth session, lower case; undefined when signed out. */
  readonly sessionWallet: () => Promise<Hex | undefined>;
  /** Calls `listener` when the auth session ends (signed out here or in another tab). */
  readonly onSignedOut: (listener: () => void) => () => void;
  /** The pref rows of the wallet at the places. */
  readonly readPrefs: (wallet: Hex, places: readonly PrefPlace[]) => Promise<PrefRow[]>;
  /** Writes pref rows of the wallet. */
  readonly writePrefs: (wallet: Hex, rows: readonly PrefRow[]) => Promise<void>;
  /** The sealed cache row of the wallet in a season instance. */
  readonly readSealed: (wallet: Hex, place: PrefPlace) => Promise<SealedRow | undefined>;
  /** Writes the sealed cache row of the wallet in a season instance. */
  readonly writeSealed: (wallet: Hex, place: PrefPlace, row: SealedRow) => Promise<void>;
}

/** The sealed cache kind: a map from handle to clear value, sealed. */
export const SEALED_KIND = 'handles';

const ADDRESS = /0x[0-9a-fA-F]{40}$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The address a string names, alone or at its end (`web3:ethereum:0x...`), lower case. */
function addressIn(value: unknown): Hex | undefined {
  if (typeof value !== 'string') return undefined;
  const match = ADDRESS.exec(value.trim());
  return match === null ? undefined : (match[0].toLowerCase() as Hex);
}

/**
 * The Ethereum address of a Supabase Web3 user, lower case. Supabase keeps it in the user
 * metadata (`custom_claims.address`, or `sub` as `web3:ethereum:0x...`) and in the identity
 * data; the first that names an address wins.
 */
export function walletOfUser(user: unknown): Hex | undefined {
  if (!isRecord(user)) return undefined;
  const meta = isRecord(user.user_metadata) ? user.user_metadata : {};
  const claims = isRecord(meta.custom_claims) ? meta.custom_claims : {};
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const candidates: unknown[] = [claims.address, meta.address, meta.sub];
  for (const identity of identities) {
    if (!isRecord(identity)) continue;
    const data = isRecord(identity.identity_data) ? identity.identity_data : {};
    candidates.push(data.address, data.sub, identity.id);
  }
  for (const candidate of candidates) {
    const address = addressIn(candidate);
    if (address !== undefined) return address;
  }
  return undefined;
}

function isPrefKind(value: unknown): value is PrefKind {
  return PREF_KINDS.some((kind) => kind === value);
}

/** Pref rows from the server's answer; malformed rows are dropped. */
export function prefRowsOf(data: unknown, places: readonly PrefPlace[]): PrefRow[] {
  if (!Array.isArray(data)) return [];
  const rows: PrefRow[] = [];
  for (const row of data) {
    if (!isRecord(row) || !isPrefKind(row.kind)) continue;
    const chainId = row.chain_id;
    const game = row.game;
    if (typeof chainId !== 'number' || typeof game !== 'string') continue;
    if (!places.some((place) => place.chainId === chainId && place.game === game)) continue;
    rows.push({
      kind: row.kind,
      chainId,
      game,
      data: row.data,
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date(0).toISOString(),
    });
  }
  return rows;
}

/** The sealed row of the server's answer, or undefined. */
export function sealedRowOf(data: unknown): SealedRow | undefined {
  if (!isRecord(data)) return undefined;
  const { iv, ciphertext, version } = data;
  if (typeof iv !== 'string' || typeof ciphertext !== 'string' || typeof version !== 'number') {
    return undefined;
  }
  return { iv, ciphertext, version };
}

/** The `CloudBackend` of a Supabase client. */
export function supabaseBackend(client: SupabaseClient): CloudBackend {
  return {
    async signIn(message, signature) {
      const { data, error } = await client.auth.signInWithWeb3({
        chain: 'ethereum',
        message,
        signature,
      });
      if (error !== null) throw new CloudError('sign in');
      return walletOfUser(data.user);
    },
    async signOut() {
      // Local scope: this browser forgets the session; other devices stay signed in.
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error !== null) throw new CloudError('sign out');
    },
    async sessionWallet() {
      const { data, error } = await client.auth.getSession();
      if (error !== null) throw new CloudError('read the session');
      return data.session === null ? undefined : walletOfUser(data.session.user);
    },
    onSignedOut(listener) {
      const { data } = client.auth.onAuthStateChange((event) => {
        // Called inside the auth lock: never await a client call here.
        if (event === 'SIGNED_OUT') listener();
      });
      return () => {
        data.subscription.unsubscribe();
      };
    },
    async readPrefs(wallet, places) {
      const { data, error } = await client
        .from('player_prefs')
        .select('kind, chain_id, game, data, updated_at')
        .eq('wallet', wallet.toLowerCase())
        .in('chain_id', [...new Set(places.map((place) => place.chainId))]);
      if (error !== null) throw new CloudError('read your preferences');
      return prefRowsOf(data, places);
    },
    async writePrefs(wallet, rows) {
      if (rows.length === 0) return;
      const { error } = await client.from('player_prefs').upsert(
        rows.map((row) => ({
          wallet: wallet.toLowerCase(),
          chain_id: row.chainId,
          game: row.game,
          kind: row.kind,
          data: row.data,
          updated_at: row.updatedAt,
        })),
        { onConflict: 'wallet,chain_id,game,kind' },
      );
      if (error !== null) throw new CloudError('save your preferences');
    },
    async readSealed(wallet, place) {
      const { data, error } = await client
        .from('sealed_cache')
        .select('iv, ciphertext, version')
        .eq('wallet', wallet.toLowerCase())
        .eq('chain_id', place.chainId)
        .eq('game', place.game)
        .eq('kind', SEALED_KIND)
        .maybeSingle();
      if (error !== null) throw new CloudError('read your saved values');
      return sealedRowOf(data);
    },
    async writeSealed(wallet, place, row) {
      const { error } = await client.from('sealed_cache').upsert(
        {
          wallet: wallet.toLowerCase(),
          chain_id: place.chainId,
          game: place.game,
          kind: SEALED_KIND,
          iv: row.iv,
          ciphertext: row.ciphertext,
          version: row.version,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'wallet,chain_id,game,kind' },
      );
      if (error !== null) throw new CloudError('save your values');
    },
  };
}
