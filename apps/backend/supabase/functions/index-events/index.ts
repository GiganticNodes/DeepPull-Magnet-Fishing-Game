// The Deno entry of the `index-events` Edge Function (docs/adr/0024-hybrid-supabase.md). It
// only wires the runtime: the environment and the server. Everything else lives in modules
// without Deno globals, tested under Node (apps/backend/test). Dependencies resolve through
// this folder's deno.json (https://supabase.com/docs/guides/functions/dependencies).
import { createHandler } from './handler.ts';

const handler = createHandler({ env: (name) => Deno.env.get(name) });

Deno.serve(handler);
