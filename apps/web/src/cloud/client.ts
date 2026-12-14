import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The game's Supabase project (docs/adr/0024-hybrid-supabase.md). The project is an optional
 * helper: it indexes public events and keeps opt-in player data in sync across devices. The
 * game never needs it to play, so every caller handles `undefined` (no project configured) and
 * any failure by falling back to the chain, exactly as before the project existed.
 */

/** Where the project lives and its public (publishable) key. Both are public by design. */
export interface CloudConfig {
  readonly url: string;
  readonly publishable: string;
}

/**
 * The project of a set of client variables, or undefined when either is missing or empty. An
 * empty value means "not set", like every other variable of the root `.env`.
 */
export function cloudConfigFrom(env: {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE?: string;
}): CloudConfig | undefined {
  const url = env.VITE_SUPABASE_URL?.trim() ?? '';
  const publishable = env.VITE_SUPABASE_PUBLISHABLE?.trim() ?? '';
  if (url === '' || publishable === '') return undefined;
  return { url, publishable };
}

let cached: { readonly client: SupabaseClient | undefined } | undefined;

/**
 * The shared Supabase client of this tab, or undefined when no project is configured. Created
 * once: every module (public index, sync, sealed cache) shares one auth session and one
 * realtime connection.
 */
export function cloudClient(): SupabaseClient | undefined {
  if (cached !== undefined) return cached.client;
  const config = cloudConfigFrom(import.meta.env);
  const client =
    config === undefined
      ? undefined
      : createClient(config.url, config.publishable, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
        });
  cached = { client };
  return client;
}
