import type { GameEventRow } from './events.ts';

/**
 * Writes the index through the project's Data API (PostgREST), with a key that bypasses Row
 * Level Security: `game_events` and `index_cursor` have no write policy, so only the service role
 * writes them (docs/adr/0024-hybrid-supabase.md). With the same key it checks the cron token of
 * the `pg_cron` job (`tokenMatches`), a function only the service role may call.
 *
 * Keys: a secret key (`sb_secret_...`) is sent on the `apikey` header only, because it is not a
 * JWT; the legacy `service_role` key is a JWT and also goes on `Authorization`
 * (https://supabase.com/docs/guides/api/api-keys). Upserts use PostgREST's `on_conflict` with
 * `Prefer: resolution=merge-duplicates` (https://docs.postgrest.org/en/stable/references/api/tables_views.html#upsert).
 */

/** The cursor of one game: the index is complete for `[fromBlock, lastBlock]`. */
export interface Cursor {
  readonly fromBlock: bigint;
  readonly lastBlock: bigint;
}

export interface IndexStore {
  /** The cursors of the given games, by lowercase game address. */
  readCursors(chainId: number, games: readonly string[]): Promise<Map<string, Cursor>>;
  /** Creates the cursor of each game that has none: nothing is indexed yet. */
  createCursors(
    chainId: number,
    cursors: readonly { readonly game: string; readonly fromBlock: bigint }[],
  ): Promise<void>;
  /** Inserts the rows, or replaces a row already stored at the same position. */
  writeEvents(rows: readonly GameEventRow[]): Promise<void>;
  /** Moves the cursors of the games forward to `lastBlock`. Never moves a cursor back. */
  advanceCursors(chainId: number, games: readonly string[], lastBlock: bigint): Promise<void>;
}

/** A request to the Data API that failed. The message never holds a key. */
export class StoreError extends Error {
  override readonly name = 'StoreError';
}

export interface RestStoreOptions {
  /** The project URL, `https://<ref>.supabase.co`. */
  readonly url: string;
  /** A secret key or the legacy service role key. */
  readonly key: string;
  /** The longest wait for one request. */
  readonly timeoutMs?: number;
  /** Rows per insert request. */
  readonly batchRows?: number;
  readonly fetch?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_BATCH_ROWS = 500;

/** The headers that carry a key, by the kind of key. */
export function keyHeaders(key: string): Record<string, string> {
  // Legacy keys are JWTs (three base64url parts); the new secret keys are opaque.
  const isJwt = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key);
  return isJwt ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

function asBigInt(value: unknown, what: string): bigint {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  throw new StoreError(`${what} is not an integer.`);
}

/** A PostgREST `in` list of lowercase addresses. */
function inList(values: readonly string[]): string {
  for (const value of values) {
    if (!/^0x[0-9a-f]{40}$/.test(value)) throw new StoreError('A game address is malformed.');
  }
  return `in.(${values.join(',')})`;
}

export class RestStore implements IndexStore {
  readonly #base: string;
  readonly #headers: Record<string, string>;
  readonly #timeoutMs: number;
  readonly #batchRows: number;
  readonly #fetch: typeof fetch;

  constructor(options: RestStoreOptions) {
    this.#base = `${options.url.replace(/\/+$/, '')}/rest/v1`;
    this.#headers = { ...keyHeaders(options.key), 'Content-Type': 'application/json' };
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#batchRows = options.batchRows ?? DEFAULT_BATCH_ROWS;
    this.#fetch = options.fetch ?? fetch;
  }

  async #request(
    method: string,
    path: string,
    query: Record<string, string>,
    body: unknown,
    prefer: string | undefined,
  ): Promise<unknown> {
    const url = new URL(`${this.#base}/${path}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const headers: Record<string, string> = { ...this.#headers };
    if (prefer !== undefined) headers.Prefer = prefer;
    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(this.#timeoutMs) };
    if (body !== undefined) init.body = JSON.stringify(body);
    let response: Response;
    try {
      response = await this.#fetch(url, init);
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown error';
      throw new StoreError(`${method} ${path} did not complete (${reason}).`);
    }
    if (!response.ok) {
      // The body of a PostgREST error names the constraint or column, never a key.
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new StoreError(`${method} ${path} answered ${response.status}: ${detail}`);
    }
    if (response.status === 204) return undefined;
    const text = await response.text();
    if (text === '') return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new StoreError(`${method} ${path} did not answer JSON.`);
    }
  }

  /**
   * Asks the database whether `token` is the cron token in Vault, through the service role only
   * function `public.index_events_token_matches` (migration `0004_index_events_cron_token.sql`).
   * The token goes in the body, never in the URL. Rejects with a `StoreError` when the request
   * fails, times out, or answers anything but a boolean.
   */
  async tokenMatches(token: string): Promise<boolean> {
    const answer = await this.#request(
      'POST',
      'rpc/index_events_token_matches',
      {},
      { token },
      undefined,
    );
    if (typeof answer !== 'boolean') {
      throw new StoreError('index_events_token_matches did not answer a boolean.');
    }
    return answer;
  }

  async readCursors(chainId: number, games: readonly string[]): Promise<Map<string, Cursor>> {
    const cursors = new Map<string, Cursor>();
    if (games.length === 0) return cursors;
    const rows = await this.#request(
      'GET',
      'index_cursor',
      {
        select: 'game,from_block,last_block',
        chain_id: `eq.${chainId}`,
        game: inList(games),
      },
      undefined,
      undefined,
    );
    if (!Array.isArray(rows)) throw new StoreError('index_cursor did not answer a list.');
    for (const row of rows as unknown[]) {
      if (typeof row !== 'object' || row === null) continue;
      const fields = row as Record<string, unknown>;
      if (typeof fields.game !== 'string') continue;
      cursors.set(fields.game, {
        fromBlock: asBigInt(fields.from_block, 'from_block'),
        lastBlock: asBigInt(fields.last_block, 'last_block'),
      });
    }
    return cursors;
  }

  async createCursors(
    chainId: number,
    cursors: readonly { readonly game: string; readonly fromBlock: bigint }[],
  ): Promise<void> {
    if (cursors.length === 0) return;
    const now = new Date().toISOString();
    await this.#request(
      'POST',
      'index_cursor',
      { on_conflict: 'chain_id,game' },
      cursors.map((cursor) => ({
        chain_id: chainId,
        game: cursor.game,
        from_block: cursor.fromBlock.toString(10),
        last_block: (cursor.fromBlock - 1n).toString(10),
        updated_at: now,
      })),
      'resolution=ignore-duplicates,return=minimal',
    );
  }

  async writeEvents(rows: readonly GameEventRow[]): Promise<void> {
    for (let start = 0; start < rows.length; start += this.#batchRows) {
      await this.#request(
        'POST',
        'game_events',
        { on_conflict: 'chain_id,game,block_number,log_index' },
        rows.slice(start, start + this.#batchRows),
        'resolution=merge-duplicates,return=minimal',
      );
    }
  }

  async advanceCursors(
    chainId: number,
    games: readonly string[],
    lastBlock: bigint,
  ): Promise<void> {
    if (games.length === 0) return;
    await this.#request(
      'PATCH',
      'index_cursor',
      {
        chain_id: `eq.${chainId}`,
        game: inList(games),
        // Two runs that overlap never move a cursor back.
        last_block: `lt.${lastBlock.toString(10)}`,
      },
      { last_block: lastBlock.toString(10), updated_at: new Date().toISOString() },
      'return=minimal',
    );
  }
}
