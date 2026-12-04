import { CHARACTERS, LAKE_IDS, type CharacterId, type LakeId } from '@deeppull/game-data';

import { lakeLocation } from '../../assets/manifest.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { lakeSite, type Place, type Pose } from '../world-layout.ts';
import { useConversationStore } from './conversation.ts';
import { registerInteractable } from './registry.ts';

/** How close the player walks up to the fishing spot of a lake, in meters. */
export const FISHING_REACH_METERS = 2.5;

/** The prompt at the fishing spot. */
export const FISHING_LABEL = 'Fish';

/**
 * Where the player walks up to fish at a lake: the approach of the lake's location when it is in
 * the scene (its fishing spot, or the foot of a deck too high to step onto), else the fishing
 * spot of the placeholder lake.
 */
export function fishingApproachOf(lakeId: LakeId, mounted: MountedLocation | undefined): Place {
  return mounted?.approach ?? lakeSite(lakeId).fishingSpot;
}

/**
 * The fishing spot of every lake (open world plan ruling 4): walking onto it and using it opens
 * the fishing panel; the angler then stands at the stance of the lake's location, and the lake
 * scene frames the water while the panel is open. The spots move when a location enters or
 * leaves the scene.
 *
 * @returns A function that removes them.
 */
export function registerFishingSpots(): () => void {
  let removers: (() => void)[] = [];
  const register = (loaded: ReturnType<typeof useLocationStore.getState>['loaded']) => {
    for (const remove of removers) remove();
    removers = LAKE_IDS.map((lakeId) =>
      registerInteractable({
        id: `fishing:${lakeId}`,
        position: fishingApproachOf(lakeId, loaded[lakeLocation(lakeId)]),
        radius: FISHING_REACH_METERS,
        label: FISHING_LABEL,
        onInteract: () => {
          usePlayerStore.getState().openPanel('fishing');
        },
      }),
    );
  };
  register(useLocationStore.getState().loaded);
  const unsubscribe = useLocationStore.subscribe((state, previous) => {
    if (state.loaded !== previous.loaded) register(state.loaded);
  });
  return () => {
    unsubscribe();
    for (const remove of removers) remove();
    removers = [];
  };
}

/**
 * The characters, each one talked to by walking up and using it: the conversation starts, the
 * dialogue layer answers with a line, and the character's counter opens.
 *
 * @returns A function that removes them.
 */
export function registerCharacters(
  poses: Readonly<Record<CharacterId, Pose>>,
  reach: number,
): () => void {
  const removers = (Object.keys(poses) as CharacterId[]).map((id) =>
    registerInteractable({
      id: `character:${id}`,
      position: poses[id],
      radius: reach,
      label: CHARACTERS[id].name,
      onInteract: () => {
        useConversationStore.getState().talkTo(id, poses[id], performance.now());
      },
    }),
  );
  return () => {
    for (const remove of removers) remove();
  };
}
