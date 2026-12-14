/**
 * Keep-alive of the Supabase helper backend (docs/adr/0024-hybrid-supabase.md): a Vercel
 * Function that the daily Vercel Cron job of `vercel.json` calls. It bumps the heartbeat row
 * through `public.touch_heartbeat()`, a security definer function that `anon` may call, over the
 * project's Data API, so the Free project sees activity every day and is not paused
 * (https://supabase.com/docs/guides/platform/free-plan-pausing).
 *
 * Signature: the `fetch` Web Standard export of Vercel Functions
 * (https://vercel.com/docs/functions/functions-api-reference#fetch-web-standard). Vercel Cron
 * sends a GET request; when the project has a `CRON_SECRET` variable, Vercel sends it as
 * `Authorization: Bearer <CRON_SECRET>` and only that request is served
 * (https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs).
 *
 * Variables (Vercel project settings, server side): `SUPABASE_URL` and `SUPABASE_PUBLISHABLE`.
 * Vercel hands every project variable to its functions, so the `VITE_SUPABASE_URL` and
 * `VITE_SUPABASE_PUBLISHABLE` values of the client build serve as well when the server names are
 * not set. The publishable key is public by design; the answer never echoes it, the URL, or an
 * error text. This file imports nothing, so Vercel builds it without the workspace packages.
 */

/** The longest wait for the project, well under the function's time limit. */
export const KEEPALIVE_TIMEOUT_MS = 5_000;

export type EnvValues = Readonly<Record<string, string | undefined>>;

export interface SupabaseTarget {
  readonly url: string;
  readonly key: string;
}

function value(env: EnvValues, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw === undefined || raw === '' ? undefined : raw;
}

/** The project URL and publishable key: the server names first, the client names second. */
export function supabaseTarget(env: EnvValues): SupabaseTarget | undefined {
  const url = value(env, 'SUPABASE_URL') ?? value(env, 'VITE_SUPABASE_URL');
  const key = value(env, 'SUPABASE_PUBLISHABLE') ?? value(env, 'VITE_SUPABASE_PUBLISHABLE');
  if (url === undefined || key === undefined || !/^https:\/\/\S+$/.test(url)) return undefined;
  return { url: url.replace(/\/+$/, ''), key };
}

/** The headers that carry the key: a legacy anon key is a JWT and goes on both headers. */
export function keyHeaders(key: string): Record<string, string> {
  const isJwt = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key);
  return isJwt ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

/** Calls `public.touch_heartbeat()`. True when the project answered with success. */
export async function touchHeartbeat(
  target: SupabaseTarget,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = KEEPALIVE_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const response = await fetcher(`${target.url}/rest/v1/rpc/touch_heartbeat`, {
      method: 'POST',
      headers: { ...keyHeaders(target.key), 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The body is not needed: the function returns nothing.
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function answer(status: number, ok: boolean): Response {
  return new Response(JSON.stringify({ ok }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** Serves one request of the keep-alive. */
export async function handleKeepalive(
  request: Request,
  env: EnvValues,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== 'GET') return answer(405, false);
  const secret = value(env, 'CRON_SECRET');
  if (secret !== undefined && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return answer(401, false);
  }
  const target = supabaseTarget(env);
  if (target === undefined) return answer(503, false);
  return (await touchHeartbeat(target, fetcher)) ? answer(200, true) : answer(503, false);
}

/** The environment of the function, read without depending on Node's types. */
function processEnv(): EnvValues {
  const host = globalThis as { process?: { env?: EnvValues } };
  return host.process?.env ?? {};
}

export default {
  fetch(request: Request): Promise<Response> {
    return handleKeepalive(request, processEnv());
  },
};
