import { Entity } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { drawBody, rememberPose, snapSyncedBody, syncedBody } from './body-sync.ts';
import type { RapierRigidBody } from './rapier.ts';

/** A kinematic body reduced to what the sync reads; `put` teleports it. */
function fakeBody(x: number, y: number, z: number) {
  const at = { x, y, z };
  const body = {
    translation: () => ({ ...at }),
    rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
    isSleeping: () => false,
  };
  return {
    body: body as unknown as RapierRigidBody,
    put(nx: number, ny: number, nz: number) {
      at.x = nx;
      at.y = ny;
      at.z = nz;
    },
  };
}

describe('snapSyncedBody', () => {
  it('draws a body that was put somewhere at its new place, never between the old and new', () => {
    // The walking body waited at the driver door (-36.4, -722) while the player drove 120 m.
    const player = fakeBody(-36.4, 0, -722);
    const entity = new Entity('player');
    const synced = syncedBody(player.body, entity);
    rememberPose(synced);
    drawBody(synced, 0.5);
    // Getting out at the vehicle's door, far from where the body waited.
    player.put(-35.3, 0, -602);
    snapSyncedBody([synced], player.body);
    // Drawn at once where it stands up ...
    expect(entity.getPosition().z).toBeCloseTo(-602, 5);
    // ... and still there when the next frame interpolates from the last step's start.
    drawBody(synced, 0.5);
    expect(entity.getPosition().x).toBeCloseTo(-35.3, 5);
    expect(entity.getPosition().z).toBeCloseTo(-602, 5);
  });

  it('slid across the gap before: the interpolation started from the old place', () => {
    const player = fakeBody(-36.4, 0, -722);
    const entity = new Entity('player');
    const synced = syncedBody(player.body, entity);
    rememberPose(synced);
    player.put(-35.3, 0, -602);
    drawBody(synced, 0.5);
    expect(entity.getPosition().z).toBeCloseTo(-662, 5);
  });

  it('leaves other bodies alone', () => {
    const player = fakeBody(0, 0, 0);
    const other = fakeBody(5, 0, 5);
    const otherEntity = new Entity('other');
    otherEntity.setPosition(1, 2, 3);
    const otherSynced = syncedBody(other.body, otherEntity);
    snapSyncedBody([syncedBody(player.body, new Entity('player')), otherSynced], player.body);
    expect(otherEntity.getPosition().x).toBe(1);
    expect(otherSynced.hasPrevious).toBe(false);
  });
});
