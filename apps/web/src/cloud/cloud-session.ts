import { supabaseBackend, type CloudBackend } from './backend.ts';
import { cloudClient } from './client.ts';
import { createCloudSession, type CloudSession, type CloudState } from './session.ts';

/**
 * The one sync session of this tab, over the shared Supabase client. Without a configured
 * project it is the `off` session: the settings control is hidden and nothing is ever sent.
 */

let backend: { readonly value: CloudBackend | undefined } | undefined;
let session: CloudSession | undefined;

/** The backend of the configured project, or undefined. */
export function cloudBackend(): CloudBackend | undefined {
  if (backend === undefined) {
    const client = cloudClient();
    backend = { value: client === undefined ? undefined : supabaseBackend(client) };
  }
  return backend.value;
}

/** The page the sign-in message names: origin and path only. */
function currentPage() {
  return {
    host: window.location.host,
    origin: window.location.origin,
    pathname: window.location.pathname,
  };
}

/** The sync session of this tab. */
export function cloudSession(): CloudSession {
  session ??= createCloudSession(cloudBackend(), { page: currentPage });
  return session;
}

/** The state of the sync session: off, signed out, signing in, signed in, or error. */
export function useCloudSession(): CloudState {
  return cloudSession().store((state) => state);
}
