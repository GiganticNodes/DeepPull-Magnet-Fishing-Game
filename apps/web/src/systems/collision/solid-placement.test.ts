import { describe, expect, it } from 'vitest';

import { MIN_HALF_THICKNESS, characterSolid, placeSolid, solidCenter } from './solid-placement.ts';
import {
  KEEP_MARGIN,
  PLAYER_REACH,
  REFRESH_METERS,
  REFRESH_SECONDS,
  ReachGate,
  VEHICLE_REACH,
  farthestReach,
  keepSolid,
  solidFocuses,
} from './solid-reach.ts';

describe('placeSolid', () => {
  it('turns and scales a trunk that stands off the origin', () => {
    const solid = placeSolid(
      { kind: 'cylinder', x: 1, z: 0, radius: 0.4, bottom: 0, top: 4 },
      { x: 10, y: 2, z: -5, yaw: Math.PI / 2, scale: 1.5 },
    );
    expect(solid?.kind).toBe('cylinder');
    if (solid?.kind !== 'cylinder') return;
    // +X of the model turns to -Z of the world at a quarter turn.
    expect(solid.x).toBeCloseTo(10, 5);
    expect(solid.z).toBeCloseTo(-6.5, 5);
    expect(solid.y).toBeCloseTo(2 + 3, 5);
    expect(solid.halfHeight).toBeCloseTo(3, 5);
    expect(solid.radius).toBeCloseTo(0.6, 5);
  });

  it('stretches a fence panel along its length and keeps thin rails thick enough', () => {
    const solid = placeSolid(
      { kind: 'box', minX: -0.03, maxX: 0.03, minZ: 0, maxZ: 3, bottom: 0, top: 1.1 },
      { x: 0, y: 0, z: 0, yaw: 0, scale: 1, stretch: 2 },
    );
    expect(solid).toMatchObject({ kind: 'cuboid', z: 3, halfZ: 3, halfX: MIN_HALF_THICKNESS });
  });

  it('places the points of a hull', () => {
    const solid = placeSolid(
      { kind: 'hull', points: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]), bottom: 0, top: 1 },
      { x: 5, y: 1, z: 5, yaw: 0, scale: 2 },
    );
    expect(solid?.kind).toBe('hull');
    if (solid?.kind !== 'hull') return;
    expect(Array.from(solid.points)).toEqual([7, 1, 5, 5, 3, 5, 5, 1, 7]);
    expect(solidCenter(solid).x).toBeCloseTo(17 / 3, 5);
  });

  it('leaves out copies too low to collide, such as pebbles', () => {
    const rock = { kind: 'cylinder', x: 0, z: 0, radius: 1, bottom: 0, top: 1.3 } as const;
    expect(placeSolid(rock, { x: 0, y: 0, z: 0, yaw: 0, scale: 0.15 })).toBeUndefined();
    expect(placeSolid(rock, { x: 0, y: 0, z: 0, yaw: 0, scale: 0.6 })).toBeDefined();
  });

  it('stands a character on its feet', () => {
    const solid = characterSolid(3, 0, 4, 1);
    expect(solid).toMatchObject({ kind: 'capsule', x: 3, z: 4 });
    if (solid.kind !== 'capsule') return;
    expect(solid.y - solid.halfHeight - solid.radius).toBeCloseTo(0, 5);
    expect(solid.y + solid.halfHeight + solid.radius).toBeCloseTo(1.75, 5);
  });
});

describe('solid reach', () => {
  const parkedVehicle = { present: true, x: 100, z: 0, speed: 0 };

  it('follows the player on foot and the vehicle, longer ahead of a fast one', () => {
    const walking = solidFocuses({
      player: { onFoot: true, x: 0, z: 0 },
      vehicle: parkedVehicle,
    });
    expect(walking).toEqual([
      { x: 0, z: 0, reach: PLAYER_REACH },
      { x: 100, z: 0, reach: VEHICLE_REACH },
    ]);
    const driving = solidFocuses({
      player: { onFoot: false, x: 0, z: 0 },
      vehicle: { ...parkedVehicle, speed: -20 },
    });
    expect(driving).toHaveLength(1);
    expect(driving[0]?.reach).toBeGreaterThan(VEHICLE_REACH + 20);
    expect(farthestReach(driving)).toBe((driving[0]?.reach ?? 0) + KEEP_MARGIN);
  });

  it('makes colliders within reach and keeps them a little longer', () => {
    const focuses = [{ x: 0, z: 0, reach: 20 }];
    expect(keepSolid(focuses, 19, 0, false)).toBe(true);
    expect(keepSolid(focuses, 25, 0, false)).toBe(false);
    expect(keepSolid(focuses, 25, 0, true)).toBe(true);
    expect(keepSolid(focuses, 20 + KEEP_MARGIN + 1, 0, true)).toBe(false);
    expect(keepSolid([], 0, 0, true)).toBe(false);
  });

  it('looks again when a focus moves, the source changes, or time passes', () => {
    const gate = new ReachGate();
    const at = (x: number) => [{ x, z: 0, reach: 20 }];
    expect(gate.due(at(0), 1, 0)).toBe(true);
    expect(gate.due(at(1), 1, 0.1)).toBe(false);
    expect(gate.due(at(REFRESH_METERS + 0.5), 1, 0.2)).toBe(true);
    expect(gate.due(at(REFRESH_METERS + 0.5), 2, 0.3)).toBe(true);
    expect(gate.due(at(REFRESH_METERS + 0.5), 2, 0.3 + REFRESH_SECONDS)).toBe(true);
    expect(gate.due([], 2, 0.3 + REFRESH_SECONDS)).toBe(true);
  });
});
