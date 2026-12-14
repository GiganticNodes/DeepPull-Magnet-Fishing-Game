import { sepolia } from 'viem/chains';

import { isAuthorized, writeKey, type CronTokenCheck, type EnvReader } from './access.ts';
import { rpcChain, type ChainSource } from './chain.ts';
import { INDEXED_GAMES } from './generated/game.ts';
import { runIndexer, type IndexedGameConfig } from './indexer.ts';
import { DEFAULT_INITIAL_SPAN, SpanGovernor, errorText } from './log-pages.ts';
import { RestStore, type IndexStore } from './store.ts';

/**
 * The HTTP side of the `index-events` Edge Function, free of Deno globals so it is tested under
 * Node. `index.ts` hands it `Deno.env` and serves it.
 *
 * The function runs with no function secret at all. Variables:
 * - `SEPOLIA_RPC_URL` (function secret, optional): the JSON-RPC endpoint the logs are read from.
 *   Without it the function reads from viem's own public Sepolia endpoint
 *   (`sepolia.rpcUrls.default` of `viem/chains`, `PUBLIC_SEPOLIA_RPC_URL`).
 * - `INDEX_LOG_SPAN_MAX` (function secret, optional): the largest `eth_getLogs` block range the
 *   endpoint answers, for example `10` on the Alchemy free tier. Without it a page of the public
 *   endpoint never exceeds `PUBLIC_RPC_SPAN_MAX` (10) blocks, and the page size of an endpoint
 *   set in `SEPOLIA_RPC_URL` is learned from its refusals, starting at 10 blocks.
 * - `SUPABASE_URL`, `SUPABASE_SECRET_KEYS`, `SUPABASE_SERVICE_ROLE_KEY`: injected by Supabase
 *   (https://supabase.com/docs/guides/functions/secrets).
 *
 * Callers (`access.ts`): a secret key of the project (manual runs), or the cron token of the
 * `pg_cron` job, which the database confirms through the Data API with the write key.
 */

/** Wall clock time of one run: well under the 150 s limit of the Free plan, and under the cron
 * interval, so two runs rarely overlap (https://supabase.com/docs/guides/functions/limits). */
export const RUN_BUDGET_MS = 20_000;

/** Blocks under the head left for the next run (about 24 s on Sepolia). */
export const CONFIRMATIONS = 2n;

/** The endpoint read when `SEPOLIA_RPC_URL` is not set: viem's default for Sepolia. */
export const PUBLIC_SEPOLIA_RPC_URL: string = sepolia.rpcUrls.default.http[0];

/**
 * The largest page asked of the public endpoint when `INDEX_LOG_SPAN_MAX` is not set: 10 blocks,
 * the first page size of every endpoint (`DEFAULT_INITIAL_SPAN`, what the Alchemy free tier
 * answers). The public endpoint publishes no limit, so it is never asked for more than that and
 * never refuses a range in a way the pager might not recognize. Sepolia makes about 2.5 blocks
 * per 30 s run, so 10 block pages still catch up quickly.
 */
export const PUBLIC_RPC_SPAN_MAX: bigint = DEFAULT_INITIAL_SPAN;

export interface HandlerDependencies {
  readonly env: EnvReader;
  readonly games?: readonly IndexedGameConfig[];
  readonly chainFor?: (rpcUrl: string) => ChainSource;
  readonly storeFor?: (url: string, key: string) => IndexStore;
  /** How a cron token is checked, given the project URL and the write key. */
  readonly tokenCheckFor?: (url: string, key: string) => CronTokenCheck;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Where a failure is reported. The text it gets is already redacted. */
  readonly report?: (message: string) => void;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** An error's text without URLs (an RPC URL carries its API key) or the given values. */
export function redact(text: string, secrets: readonly string[]): string {
  let clean = text;
  for (const secret of secrets) {
    if (secret.length >= 6) clean = clean.split(secret).join('[redacted]');
  }
  return clean.replace(/\b(?:https?|wss?):\/\/\S+/gi, '[url]').slice(0, 1_000);
}

/** The `INDEX_LOG_SPAN_MAX` value, or undefined when it is unset or not a positive integer. */
export function spanMax(value: string | undefined): bigint | undefined {
  if (value === undefined || !/^\s*\d+\s*$/.test(value)) return undefined;
  const span = BigInt(value.trim());
  return span >= 1n ? span : undefined;
}

export function createHandler(deps: HandlerDependencies): (request: Request) => Promise<Response> {
  const games = deps.games ?? INDEXED_GAMES;
  const chainFor = deps.chainFor ?? ((rpcUrl: string) => rpcChain({ rpcUrl }));
  const storeFor = deps.storeFor ?? ((url: string, key: string) => new RestStore({ url, key }));
  const tokenCheckFor =
    deps.tokenCheckFor ??
    ((url: string, key: string): CronTokenCheck => {
      const store = new RestStore({ url, key });
      return (token) => store.tokenMatches(token);
    });
  const report =
    deps.report ??
    ((message: string) => {
      console.error(message);
    });
  // A warm worker serves several runs: what one run learned about the endpoint stays.
  const governors = new Map<string, SpanGovernor>();

  /**
   * The cron token check of this request: undefined when the project URL or the write key is
   * missing (only a secret key gets in then). A failure is reported redacted and counts as a
   * wrong token, so the caller sees 401 and nothing more.
   */
  function tokenCheck(projectUrl: string, key: string): CronTokenCheck | undefined {
    if (projectUrl === '' || key === '') return undefined;
    const check = tokenCheckFor(projectUrl, key);
    return async (token) => {
      try {
        return await check(token);
      } catch (error) {
        const name = error instanceof Error ? error.name : 'Error';
        report(
          `index-events token check failed: ${name}: ${redact(errorText(error), [token, key])}`,
        );
        return false;
      }
    };
  }

  return async (request) => {
    if (request.method !== 'POST') return json(405, { error: 'method not allowed' });

    const configuredRpcUrl = deps.env('SEPOLIA_RPC_URL')?.trim() ?? '';
    const rpcUrl = configuredRpcUrl === '' ? PUBLIC_SEPOLIA_RPC_URL : configuredRpcUrl;
    const projectUrl = deps.env('SUPABASE_URL')?.trim() ?? '';
    const key = writeKey(deps.env) ?? '';
    if (!(await isAuthorized(request, deps.env, tokenCheck(projectUrl, key)))) {
      return json(401, { error: 'unauthorized' });
    }

    const missing = [
      ...(projectUrl === '' ? ['SUPABASE_URL'] : []),
      ...(key === '' ? ['SUPABASE_SECRET_KEYS'] : []),
    ];
    if (missing.length > 0) return json(503, { error: 'not configured', missing });

    const max =
      spanMax(deps.env('INDEX_LOG_SPAN_MAX')) ??
      (configuredRpcUrl === '' ? PUBLIC_RPC_SPAN_MAX : undefined);
    const governorKey = `${rpcUrl}\n${String(max)}`;
    let governor = governors.get(governorKey);
    if (governor === undefined) {
      governor = new SpanGovernor({ initial: DEFAULT_INITIAL_SPAN, max });
      governors.set(governorKey, governor);
    }

    try {
      const result = await runIndexer({
        games,
        chain: chainFor(rpcUrl),
        store: storeFor(projectUrl, key),
        governor,
        budgetMs: RUN_BUDGET_MS,
        confirmations: CONFIRMATIONS,
        ...(deps.now === undefined ? {} : { now: deps.now }),
        ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
      });
      return json(200, { ok: true, ...result });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      report(`index-events failed: ${name}: ${redact(errorText(error), [rpcUrl, key])}`);
      return json(502, { error: 'indexing failed' });
    }
  };
}
