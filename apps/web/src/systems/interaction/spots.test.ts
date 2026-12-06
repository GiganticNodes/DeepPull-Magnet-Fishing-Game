import { CHARACTERS, type CharacterId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { Pose } from '../world-layout.ts';
import { registeredInteractables } from './registry.ts';
import { characterLabel, registerCharacters, setCharacterLabel } from './spots.ts';

function entryOf(id: string) {
  return [...registeredInteractables()].find((entry) => entry.id === id);
}

const POSES = {
  merchant: { x: 1, z: 2, heading: 0 },
  mechanic: { x: 5, z: 6, heading: 0 },
} as Readonly<Record<CharacterId, Pose>>;

describe('the interactables of the interact key', () => {
  it('never hold a lake: fishing is the fish key at any shore (bug 87)', () => {
    const remove = registerCharacters(POSES, 2);
    const ids = [...registeredInteractables()].map((entry) => entry.id);
    expect(ids.some((id) => id.startsWith('fishing:'))).toBe(false);
    remove();
  });

  it('carry a character label and go back to the name', () => {
    const remove = registerCharacters(POSES, 2);
    expect(entryOf('character:merchant')?.label).toBe(CHARACTERS.merchant.name);
    setCharacterLabel('merchant', 'Travel here (36 s)');
    expect(characterLabel('merchant')).toBe('Travel here (36 s)');
    expect(entryOf('character:merchant')?.label).toBe('Travel here (36 s)');
    setCharacterLabel('merchant', undefined);
    expect(entryOf('character:merchant')?.label).toBe(CHARACTERS.merchant.name);
    remove();
    expect(entryOf('character:merchant')).toBeUndefined();
  });
});
