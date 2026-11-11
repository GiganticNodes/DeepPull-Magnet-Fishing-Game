import { CHARACTERS, LAKE_IDS, type CharacterId } from '@deeppull/game-data';

import { usePlayerStore } from '../../state/player-store.ts';
import { lakeSite, type Pose } from '../world-layout.ts';
import { useConversationStore } from './conversation.ts';
import { registerInteractable } from './registry.ts';

/** How close the player walks up to the fishing spot of a lake, in meters. */
export const FISHING_REACH_METERS = 2.5;

/** The prompt at the fishing spot. */
export const FISHING_LABEL = 'Fish';

/**
 * The fishing spot of every lake (open world plan ruling 4): walking onto it and using it opens
 * the fishing panel; the lake scene frames the water while the panel is open.
 *
 * @returns A function that removes them.
 */
export function registerFishingSpots(): () => void {
  const removers = LAKE_IDS.map((lakeId) =>
    registerInteractable({
      id: `fishing:${lakeId}`,
      position: lakeSite(lakeId).fishingSpot,
      radius: FISHING_REACH_METERS,
      label: FISHING_LABEL,
      onInteract: () => {
        usePlayerStore.getState().openPanel('fishing');
      },
    }),
  );
  return () => {
    for (const remove of removers) remove();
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
