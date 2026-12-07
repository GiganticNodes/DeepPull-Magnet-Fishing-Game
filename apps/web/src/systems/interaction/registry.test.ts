import { describe, expect, it } from 'vitest';

import { CLOSE_METERS, interactKeyOf, pickInteractable, type Interactable } from './registry.ts';

/**
 * One target per key (GTA V's split): E picks the best character, counter, door, or travel post
 * (in front first, then the nearest), F picks the vehicle in reach, and neither key ever offers
 * the other's targets.
 */

function target(id: string, x: number, z: number, extra: Partial<Interactable> = {}): Interactable {
  return { id, position: { x, z }, radius: 3, label: id, onInteract: () => undefined, ...extra };
}

/** The player at the origin, facing +z (heading 0). */
const PLAYER = { x: 0, z: 0, heading: 0 };

describe('the E target', () => {
  it('is the nearest target in front of the player', () => {
    const near = target('character:merchant', 0, 1.5);
    const far = target('post:town', 0.3, 2.5);
    expect(pickInteractable([far, near], PLAYER)?.id).toBe('character:merchant');
  });

  it('prefers a target in front over a closer one behind the player', () => {
    const behind = target('character:kid', 0, -(CLOSE_METERS - 0.2));
    const ahead = target('character:merchant', 0, 2.5);
    expect(pickInteractable([behind, ahead], PLAYER)?.id).toBe('character:merchant');
    // With nothing in front, the one close behind is still offered.
    expect(pickInteractable([behind], PLAYER)?.id).toBe('character:kid');
  });

  it('ignores targets behind the player past arm reach, and out of reach', () => {
    expect(pickInteractable([target('post:town', 0, -2)], PLAYER)).toBeUndefined();
    expect(pickInteractable([target('post:town', 0, 3.5)], PLAYER)).toBeUndefined();
  });

  it('breaks a tie by id, so the choice never flickers', () => {
    const a = target('character:a', 1, 1);
    const b = target('character:b', -1, 1);
    expect(pickInteractable([b, a], PLAYER)?.id).toBe('character:a');
    expect(pickInteractable([a, b], PLAYER)?.id).toBe('character:a');
  });

  it('never offers the vehicle, even when it is the nearest thing in front', () => {
    const car = target('vehicle', 0, 0.8, { key: 'vehicle', anyFacing: true });
    const merchant = target('character:merchant', 0, 2.5);
    expect(pickInteractable([car, merchant], PLAYER)?.id).toBe('character:merchant');
    expect(pickInteractable([car], PLAYER)).toBeUndefined();
  });
});

describe('the F target', () => {
  it('is the vehicle in reach, whatever way the player faces', () => {
    const car = target('vehicle', 0, -2, { key: 'vehicle', anyFacing: true });
    const merchant = target('character:merchant', 0, 1);
    expect(pickInteractable([merchant, car], PLAYER, 'vehicle')?.id).toBe('vehicle');
    expect(pickInteractable([merchant], PLAYER, 'vehicle')).toBeUndefined();
  });

  it('reads the key of an interactable, E by default', () => {
    expect(interactKeyOf(target('post:town', 0, 1))).toBe('interact');
    expect(interactKeyOf(target('vehicle', 0, 1, { key: 'vehicle' }))).toBe('vehicle');
  });
});
