/**
 * Who may run the indexer: a caller that presents one of the project's secret keys, as the
 * `pg_cron` job does (docs/runbooks/supabase.md). The function is deployed with
 * `verify_jwt = false`, so this check is the only one, as Supabase describes for
 * service-to-service calls (https://supabase.com/docs/guides/functions/auth#service-to-service-calls).
 *
 * Supabase injects the secret keys as `SUPABASE_SECRET_KEYS`, a JSON object of named keys, and
 * the legacy key as `SUPABASE_SERVICE_ROLE_KEY`
 * (https://supabase.com/docs/guides/functions/secrets). Keys are compared through their SHA-256
 * digests, so the comparison takes the same time wherever the first difference is.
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
export async function isAuthorized(request: Request, env: EnvReader): Promise<boolean> {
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
