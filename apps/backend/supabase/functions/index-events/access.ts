/**
 * Who may run the indexer (docs/runbooks/supabase.md). The function is deployed with
 * `verify_jwt = false`, so this check is the only one, as Supabase describes for
 * service-to-service calls (https://supabase.com/docs/guides/functions/auth#service-to-service-calls).
 * A request is let in when it presents either:
 *
 * - one of the project's secret keys, on `apikey` or as a bearer token (manual runs). Supabase
 *   injects the secret keys as `SUPABASE_SECRET_KEYS`, a JSON object of named keys, and the
 *   legacy key as `SUPABASE_SERVICE_ROLE_KEY` (https://supabase.com/docs/guides/functions/secrets).
 *   Keys are compared through their SHA-256 digests, so the comparison takes the same time
 *   wherever the first difference is.
 * - the cron token on `x-deeppull-cron-token`, as the `pg_cron` job does. The token lives only in
 *   Vault (migration `0004_index_events_cron_token.sql`); the function asks the database whether
 *   it matches, through `public.index_events_token_matches`, with its own secret key. A failed or
 *   slow check lets nobody in.
 */

export type EnvReader = (name: string) => string | undefined;

/** Every key that may run the indexer, from the injected variables. Empty values are dropped. */
export function acceptedKeys(env: EnvReader): string[] {
  const keys: string[] = [];
  const named = env('SUPABASE_SECRET_KEYS');
  if (named !== undefined && named.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(named);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        for (const value of Object.values(parsed as Record<string, unknown>)) {
          if (typeof value === 'string' && value !== '') keys.push(value);
        }
      }
    } catch {
      // A malformed variable accepts nothing from it.
    }
  }
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy !== undefined && legacy !== '') keys.push(legacy);
  return keys;
}

/** The key the request presents on `apikey`, or as a bearer token. */
export function presentedKey(request: Request): string | undefined {
  const apikey = request.headers.get('apikey');
  if (apikey !== null && apikey !== '') return apikey;
  const authorization = request.headers.get('authorization');
  const bearer = authorization === null ? null : /^Bearer\s+(\S+)$/i.exec(authorization);
  return bearer?.[1];
}

async function digest(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

/** True when the request presents one of the accepted keys. */
export async function hasSecretKey(request: Request, env: EnvReader): Promise<boolean> {
  const presented = presentedKey(request);
  const keys = acceptedKeys(env);
  if (presented === undefined || keys.length === 0) return false;
  const presentedDigest = await digest(presented);
  let match = false;
  for (const key of keys) {
    // Every key is compared, so the time does not tell which one matched.
    if (sameBytes(presentedDigest, await digest(key))) match = true;
  }
  return match;
}

/** The header the `pg_cron` job sends its token on. Not `apikey`: the gateway reads that one. */
export const CRON_TOKEN_HEADER = 'x-deeppull-cron-token';

/** Longest token sent on to the database; the migration makes 64 characters. */
export const CRON_TOKEN_MAX_LENGTH = 256;

/** Asks the database whether a cron token is right. It may reject; that means no. */
export type CronTokenCheck = (token: string) => Promise<boolean>;

/** The cron token the request presents, or undefined when it has none of a sane length. */
export function presentedCronToken(request: Request): string | undefined {
  const token = request.headers.get(CRON_TOKEN_HEADER)?.trim() ?? '';
  return token === '' || token.length > CRON_TOKEN_MAX_LENGTH ? undefined : token;
}

/**
 * True when the request presents one of the accepted keys, or a cron token that `checkToken`
 * confirms. Without `checkToken` only keys are accepted. A check that rejects lets nobody in.
 */
export async function isAuthorized(
  request: Request,
  env: EnvReader,
  checkToken?: CronTokenCheck,
): Promise<boolean> {
  if (await hasSecretKey(request, env)) return true;
  const token = presentedCronToken(request);
  if (token === undefined || checkToken === undefined) return false;
  try {
    return await checkToken(token);
  } catch {
    return false;
  }
}

/** The key the indexer writes with: the `default` secret key, else the legacy service role key. */
export function writeKey(env: EnvReader): string | undefined {
  const named = env('SUPABASE_SECRET_KEYS');
  if (named !== undefined && named.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(named);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const value = (parsed as Record<string, unknown>).default;
        if (typeof value === 'string' && value !== '') return value;
      }
    } catch {
      // Fall through to the legacy key.
    }
  }
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  return legacy === undefined || legacy === '' ? undefined : legacy;
}
