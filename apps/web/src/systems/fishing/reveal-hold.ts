import { castStage, type CastProgress, type RigStage } from './rig-stage.ts';

/**
 * The HUD's coins and cargo wait for the catch (bug 51). The balances of a cast are decrypted as
 * soon as its transaction is mined, a few seconds before the magnet comes out of the water in
 * the world, so the counters told the result before the line did. While the line is still out
 * (the throw, the flight, the sink, the pull), the counters keep the values they showed when the
 * throw went; they move on once the magnet surfaces, the blast goes, or the cast fails.
 * Presentation only.
 */

/** The stages before the result shows in the world. */
const BEFORE_REVEAL: ReadonlySet<RigStage | 'rest'> = new Set<RigStage | 'rest'>([
  'throw',
  'flight',
  'sink',
  'tighten',
  'pull',
]);

/** The counters never wait longer than this after a throw, in milliseconds. */
export const REVEAL_HOLD_MAX_MS = 60_000;

/** True while the counters should keep the values they showed before the throw. */
export function revealPending(cast: CastProgress | undefined, nowMs: number): boolean {
  if (cast === undefined || cast.phase === 'failed') return false;
  if (nowMs - cast.startedAt > REVEAL_HOLD_MAX_MS) return false;
  return BEFORE_REVEAL.has(castStage(cast, nowMs).stage);
}
