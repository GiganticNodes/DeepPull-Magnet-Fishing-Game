import { isAuthorized, writeKey, type EnvReader } from './access.ts';
import { rpcChain, type ChainSource } from './chain.ts';
import { INDEXED_GAMES } from './generated/game.ts';
import { runIndexer, type IndexedGameConfig } from './indexer.ts';
import { DEFAULT_INITIAL_SPAN, SpanGovernor, errorText } from './log-pages.ts';
import { RestStore, type IndexStore } from './store.ts';

/**
 * The HTTP side of the `index-events` Edge Function, free of Deno globals so it is tested under
 * Node. `index.ts` hands it `Deno.env` and serves it.
 *
 * Variables:
 * - `SEPOLIA_RPC_URL` (function secret, required): the JSON-RPC endpoint the logs are read from.
 * - `INDEX_LOG_SPAN_MAX` (function secret, optional): the largest `eth_getLogs` block range the
 *   endpoint answers, for example `10` on the Alchemy free tier. Without it the page size is
 *   learned from the endpoint's refusals.
 * - `SUPABASE_URL`, `SUPABASE_SECRET_KEYS`, `SUPABASE_SERVICE_ROLE_KEY`: injected by Supabase
 *   (https://supabase.com/docs/guides/functions/secrets).
 */

/** Wall clock time of one run: well under the 150 s limit of the Free plan, and under the cron
 * interval, so two runs rarely overlap (https://supabase.com/docs/guides/functions/limits). */
export const RUN_BUDGET_MS = 20_000;

/** Blocks under the head left for the next run (about 24 s on Sepolia). */
export const CONFIRMATIONS = 2n;

export interface HandlerDependencies {
  readonly env: EnvReader;
  readonly games?: readonly IndexedGameConfig[];
  readonly chainFor?: (rpcUrl: string) => ChainSource;
  readonly storeFor?: (url: string, key: string) => IndexStore;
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
  const report =
    deps.report ??
    ((message: string) => {
      console.error(message);
    });
  // A warm worker serves several runs: what one run learned about the endpoint stays.
  const governors = new Map<string, SpanGovernor>();

  return async (request) => {
    if (request.method !== 'POST') return json(405, { error: 'method not allowed' });
    if (!(await isAuthorized(request, deps.env))) return json(401, { error: 'unauthorized' });

    const rpcUrl = deps.env('SEPOLIA_RPC_URL')?.trim() ?? '';
    const projectUrl = deps.env('SUPABASE_URL')?.trim() ?? '';
    const key = writeKey(deps.env) ?? '';
    const missing = [
      ...(rpcUrl === '' ? ['SEPOLIA_RPC_URL'] : []),
      ...(projectUrl === '' ? ['SUPABASE_URL'] : []),
      ...(key === '' ? ['SUPABASE_SECRET_KEYS'] : []),
    ];
    if (missing.length > 0) return json(503, { error: 'not configured', missing });

    const max = spanMax(deps.env('INDEX_LOG_SPAN_MAX'));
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
