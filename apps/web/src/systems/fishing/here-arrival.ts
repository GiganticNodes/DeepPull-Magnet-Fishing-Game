import { playerState, requestSpawn } from '../../entities/player/player-state.ts';
import { useWorldStore } from '../../state/world-store.ts';

/**
 * Keeps the player where it stands when a trip it started at the shore of its destination
 * arrives (`hereTrip` of the world store): the world's area changes to that lake, which would
 * otherwise stand the player up at the lake's spawn. The request is made in the store's own
 * update, before the on foot rig reacts to the new area.
 *
 * @returns A function that ends it.
 */
export function keepPlayerOnShoreArrival(): () => void {
  return useWorldStore.subscribe((state, previous) => {
    const trip = previous.hereTrip;
    if (trip === undefined || state.hereTrip !== undefined) return;
    if (state.area !== trip.to || previous.area === state.area || !playerState.onFoot) return;
    requestSpawn({
      x: playerState.x,
      y: playerState.y,
      z: playerState.z,
      heading: playerState.heading,
    });
  });
}
