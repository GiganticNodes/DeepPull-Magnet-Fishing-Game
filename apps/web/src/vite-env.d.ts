/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** RPC used by the session account and for public reads on Sepolia. */
  readonly VITE_SEPOLIA_RPC_URL?: string;
  /** Season instance the client opens: `live` or `showcase`. */
  readonly VITE_DEFAULT_SEASON?: string;
  /** URL of the optional Supabase project (ADR 0024). The game runs without it. */
  readonly VITE_SUPABASE_URL?: string;
  /** Publishable (anon) key of that project: public by design, protected by row level security. */
  readonly VITE_SUPABASE_PUBLISHABLE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
