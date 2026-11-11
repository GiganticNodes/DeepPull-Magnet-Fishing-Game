/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** RPC used by the session account and for public reads on Sepolia. */
  readonly VITE_SEPOLIA_RPC_URL?: string;
  /** Season instance the client opens: `live` or `showcase`. */
  readonly VITE_DEFAULT_SEASON?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
