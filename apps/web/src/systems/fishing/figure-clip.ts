import type { PlayerClip } from '../player/player-clips.ts';
import { fishingLive, useFishingStore } from './fishing-store.ts';
import { castStage, fishingClip } from './rig-stage.ts';

/**
 * The clip of the angler while the player fishes, for the player model (`selectPlayerClip`
 * takes it as a fact): the stage of the newest cast, or the magnet held ready. Undefined while
 * the player does not fish.
 *
 * @param nowMs `performance.now()`.
 */
export function fishingFigureClip(nowMs: number): PlayerClip | undefined {
  const state = useFishingStore.getState();
  if (state.lakeId === undefined) return undefined;
  const cast = state.cast;
  if (cast?.lakeId !== state.lakeId) {
    return fishingClip(fishingLive.charging ? 'charging' : 'ready', state.tool ?? 1, undefined);
  }
  const { stage, seconds } = castStage(cast, nowMs);
  return fishingClip(stage, cast.tool, cast.view, seconds);
}
