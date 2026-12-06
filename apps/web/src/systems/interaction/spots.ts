import { CHARACTERS, type CharacterId } from '@deeppull/game-data';

import type { Pose } from '../world-layout.ts';
import { useConversationStore } from './conversation.ts';
import { registerInteractable } from './registry.ts';

/*
 * The lakes are not interactables of the interact key: the player fishes at any shore with the
 * fish key, which `systems/fishing/shore-watch.ts` and the fishing director handle (bug 87).
 */

/** The prompt of each character when it is not its name (`town-trip.ts`). */
const characterLabels = new Map<CharacterId, string>();
/** Re-registers the characters with their current labels while they are registered. */
let refreshCharacters: (() => void) | undefined;

/**
 * Words the prompt of a character: its name, or the trip to Town its counter offers while the
 * chain has the player elsewhere (`systems/interaction/town-trip.ts`). Undefined goes back to
 * the name.
 */
export function setCharacterLabel(id: CharacterId, label: string | undefined): void {
  const before = characterLabel(id);
  if (label === undefined || label === CHARACTERS[id].name) characterLabels.delete(id);
  else characterLabels.set(id, label);
  if (characterLabel(id) !== before) refreshCharacters?.();
}

/** The prompt of a character now. */
export function characterLabel(id: CharacterId): string {
  return characterLabels.get(id) ?? CHARACTERS[id].name;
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
  let removers: (() => void)[] = [];
  const register = () => {
    for (const remove of removers) remove();
    removers = (Object.keys(poses) as CharacterId[]).map((id) =>
      registerInteractable({
        id: `character:${id}`,
        position: poses[id],
        radius: reach,
        label: characterLabel(id),
        onInteract: () => {
          useConversationStore.getState().talkTo(id, poses[id], performance.now());
        },
      }),
    );
  };
  register();
  refreshCharacters = register;
  return () => {
    if (refreshCharacters === register) refreshCharacters = undefined;
    for (const remove of removers) remove();
    removers = [];
  };
}
