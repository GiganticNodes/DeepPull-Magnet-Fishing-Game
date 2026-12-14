import type { CloudState } from '../../cloud/session.ts';

/** Words of the "Sync across devices" control (docs/adr/0024-hybrid-supabase.md). */

export const SYNC_TITLE = 'Sync across devices';

/** What sync keeps, under the title. */
export const SYNC_WHAT = 'Settings, tutorial, travel posts, and journal on every device';

/** Why two signatures, shown before the player turns it on. */
export const SYNC_HOW =
  'Two free signatures: one signs you in, one makes a key only your wallet can make. Your decrypted values are saved sealed with it, so nobody else can read them.';

/** The line of the sync row for a state. */
export function syncStatus(state: CloudState): string {
  if (state.phase === 'signingIn') return 'Sign in your wallet (1 of 2)';
  return state.phase === 'signedIn' ? 'On' : 'Off';
}

/** The line of the saved values row of a signed in wallet. */
export function savedValuesStatus(state: CloudState): string {
  if (state.cache === 'unlocking') return 'Sign in your wallet (2 of 2)';
  if (state.cache === 'locked') return 'Locked on this device';
  switch (state.unlocked) {
    case 'restored':
      return 'Opened on this device';
    case 'discarded':
      return 'The old ones could not be opened. Saving new ones';
    default:
      return 'Saved sealed as you play';
  }
}

/** What went wrong, or undefined. */
export function syncProblem(state: CloudState): string | undefined {
  switch (state.problem) {
    case 'declined':
      return 'The wallet did not sign. Sync stays off.';
    case 'unreachable':
      return 'The sync service did not answer. The game plays on without it.';
    case 'cacheDeclined':
      return 'Your saved values stay locked. Unlock them any time.';
    default:
      return undefined;
  }
}
