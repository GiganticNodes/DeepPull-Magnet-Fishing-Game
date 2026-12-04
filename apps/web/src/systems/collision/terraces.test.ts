import { describe, expect, it } from 'vitest';

import { placeTerraces } from './solid-placement.ts';
import { boxGeometry, joinGeometry } from './test-geometry.ts';
import {
  measureTerraces,
  STAIR_SLOPE,
  type TerraceBox,
  type TerraceRamp,
  type TerraceRule,
} from './terraces.ts';

const RULE: TerraceRule = { cell: 0.1, climb: 0.35, headroom: 1.7 };

/** A wedge across X (facing +Z or -Z): its edge and its toe, each with the height of its top. */
function profileOf({ points }: TerraceRamp) {
  const corners: { x: number; y: number; z: number }[] = [];
  for (let at = 0; at + 2 < points.length; at += 3) {
    corners.push({ x: points[at] ?? 0, y: points[at + 1] ?? 0, z: points[at + 2] ?? 0 });
  }
  const top = Math.max(...corners.map((corner) => corner.y));
  const edge = corners.find((corner) => corner.y === top)?.z ?? 0;
  const toe = corners.reduce((far, corner) =>
    Math.abs(corner.z - edge) > Math.abs(far.z - edge) ? corner : far,
  ).z;
  const low = Math.max(
    ...corners.filter((corner) => Math.abs(corner.z - toe) < 1e-6).map((corner) => corner.y),
  );
  const xs = corners.map((corner) => corner.x);
  return { edge, top, toe, low, minX: Math.min(...xs), maxX: Math.max(...xs) };
}

/** The height of the highest wedge's top over a ground point, or 0 over none. */
function wedgeTopAt(wedges: readonly TerraceRamp[], x: number, z: number): number {
  let best = 0;
  for (const wedge of wedges) {
    // Wedges across X only: their corners share two x values.
    if (new Set(Array.from(wedge.points).filter((_, at) => at % 3 === 0)).size !== 2) continue;
    const { edge, top, toe, low, minX, maxX } = profileOf(wedge);
    if (x < minX || x > maxX || z < Math.min(edge, toe) || z > Math.max(edge, toe)) continue;
    best = Math.max(best, top + ((low - top) * (z - edge)) / (toe - edge));
  }
  return best;
}

/** The box that holds a ground point, if any. */
function boxAt(boxes: readonly TerraceBox[], x: number, z: number): TerraceBox | undefined {
  return boxes.find((box) => x >= box.minX && x < box.maxX && z >= box.minZ && z < box.maxZ);
}

describe('building terraces', () => {
  it('stands a forecourt slab as a floor and keeps the room under its canopy open', () => {
    const station = joinGeometry(
      boxGeometry([-5, 0, -4], [5, 0.28, 4]),
      // A canopy on one post, high over the slab.
      boxGeometry([-4, 4.4, -3], [4, 4.6, 3]),
      boxGeometry([-0.15, 0.28, -0.15], [0.15, 4.4, 0.15]),
    );
    const { boxes } = measureTerraces(station, RULE);
    const floor = boxAt(boxes, 2, 2);
    expect(floor?.wall).toBe(false);
    expect(floor?.top).toBeCloseTo(0.28, 2);
    expect(floor?.bottom).toBeCloseTo(0, 6);
    // Under the canopy and away from the post, nothing rises over the slab.
    for (const [x, z] of [
      [-3, -2],
      [3, 2],
      [1, 0],
    ] as const) {
      expect(boxAt(boxes, x, z)?.top).toBeCloseTo(0.28, 2);
    }
    const post = boxAt(boxes, 0, 0);
    expect(post?.wall).toBe(true);
    expect(post?.top ?? 0).toBeGreaterThanOrEqual(4.4);
    // Off the slab lies open ground.
    expect(boxAt(boxes, 5.3, 0)).toBeUndefined();
  });

  it('measures a flight of steps as one floor per tread, each a step above the last', () => {
    const steps = joinGeometry(
      boxGeometry([-2, 0, 0], [2, 0.2, 1.5]),
      boxGeometry([-2, 0, 0], [2, 0.4, 1.0]),
      boxGeometry([-2, 0, 0], [2, 0.6, 0.5]),
    );
    const { boxes } = measureTerraces(steps, RULE);
    expect(boxAt(boxes, 0, 1.25)?.top).toBeCloseTo(0.2, 2);
    expect(boxAt(boxes, 0, 0.75)?.top).toBeCloseTo(0.4, 2);
    expect(boxAt(boxes, 0, 0.25)?.top).toBeCloseTo(0.6, 2);
    for (const z of [0.25, 0.75, 1.25]) expect(boxAt(boxes, 0, z)?.wall).toBe(false);
    // A tread's edge lies within half a cell of the model's.
    const lowest = boxAt(boxes, 0, 1.25);
    expect(Math.abs((lowest?.maxZ ?? 0) - 1.5)).toBeLessThanOrEqual(RULE.cell / 2 + 1e-9);
  });

  it('lays wedges for the walk over the risers of a flight, as steep as the stair slope', () => {
    const steps = joinGeometry(
      boxGeometry([-2, 0, 0], [2, 0.2, 1.5]),
      boxGeometry([-2, 0, 0], [2, 0.4, 1.0]),
      boxGeometry([-2, 0, 0], [2, 0.6, 0.5]),
    );
    const { boxes, stairs } = measureTerraces(steps, RULE);
    // The wedges on the front of the flight (the sides' wedges lie beyond its ends).
    const fronts = stairs
      .map(profileOf)
      .filter(
        (wedge) => wedge.minX >= -2 - 1e-6 && wedge.maxX <= 2 + 1e-6 && wedge.toe > wedge.edge,
      );
    // One wedge per riser on the front, across the whole flight.
    expect(fronts).toHaveLength(3);
    for (const wedge of fronts) {
      expect(wedge.minX).toBeLessThanOrEqual(-2 + RULE.cell / 2 + 1e-6);
      expect(wedge.maxX).toBeGreaterThanOrEqual(2 - RULE.cell / 2 - 1e-6);
      expect((wedge.top - wedge.low) / (wedge.toe - wedge.edge)).toBeCloseTo(
        Math.tan(STAIR_SLOPE),
        6,
      );
      // Each runs from a tread's edge down to the floor in front of it.
      const below = boxAt(boxes, 0, wedge.edge + RULE.cell / 2)?.top ?? 0;
      expect(wedge.low).toBeCloseTo(below, 6);
    }
    // Walking up the middle, the surface never rises faster than the stair slope.
    let last = 0;
    for (let z = 1.9; z >= 0.3; z -= 0.02) {
      const surface = Math.max(boxAt(boxes, 0, z)?.top ?? 0, wedgeTopAt(stairs, 0, z));
      expect(surface - last).toBeLessThanOrEqual(0.02 * Math.tan(STAIR_SLOPE) + 1e-6);
      last = surface;
    }
    expect(last).toBeCloseTo(0.6, 2);
  });

  it('lays no wedge against a wall or a rise higher than a step', () => {
    const block = joinGeometry(
      boxGeometry([-1, 0, -1], [1, 1.2, 1]),
      // A plinth a step high beside it, walled on the side that meets the block.
      boxGeometry([1, 0, -1], [3, 0.3, 1]),
    );
    const { boxes, stairs } = measureTerraces(block, RULE);
    expect(boxAt(boxes, 0, 0)?.wall).toBe(true);
    for (const { points } of stairs) {
      for (let at = 0; at + 2 < points.length; at += 3) {
        // Only the plinth's open sides: never up the block's face, never higher than the plinth.
        expect(points[at + 1] ?? 0).toBeLessThanOrEqual(0.3 + 1e-6);
        expect(points[at] ?? 0).toBeGreaterThanOrEqual(1 - 1e-6);
      }
    }
    expect(stairs.length).toBeGreaterThan(0);
  });

  it('fills a room closed by walls thinner than a cell, and stops at its walls', () => {
    const wall = 0.04;
    const room = joinGeometry(
      boxGeometry([-3, 0, -3], [3, 3, -3 + wall]),
      boxGeometry([-3, 0, 3 - wall], [3, 3, 3]),
      boxGeometry([-3, 0, -3], [-3 + wall, 3, 3]),
      boxGeometry([3 - wall, 0, -3], [3, 3, 3]),
      boxGeometry([-3.3, 3, -3.3], [3.3, 3.2, 3.3]),
    );
    const { boxes } = measureTerraces(room, RULE);
    for (const [x, z] of [
      [0, 0],
      [-2.98, 0],
      [0, 2.98],
      [2.5, -2.5],
    ] as const) {
      const box = boxAt(boxes, x, z);
      expect(box?.wall, `${x}, ${z}`).toBe(true);
      expect(box?.top ?? 0).toBeGreaterThanOrEqual(3);
    }
    // Under the eaves, outside the walls, the ground stays open.
    expect(boxAt(boxes, 3.2, 0)).toBeUndefined();
  });

  it('stands a counter as high as its top, and leaves the floor beside it open', () => {
    const counter = joinGeometry(
      boxGeometry([-1, 0.86, -0.3], [1, 0.9, 0.3]),
      boxGeometry([-1, 0, -0.3], [-0.9, 0.86, 0.3]),
      boxGeometry([0.9, 0, -0.3], [1, 0.86, 0.3]),
      // A floor plate to walk around it.
      boxGeometry([-2, 0, -2], [2, 0.02, 2]),
    );
    const { boxes } = measureTerraces(counter, RULE);
    expect(boxAt(boxes, 0, 0)?.top).toBeGreaterThan(0.85);
    expect(boxAt(boxes, 0, 1.5)).toBeUndefined();
  });

  it('gives a low slab ramps along its open edges, one per edge', () => {
    const slab = boxGeometry([-4, 0, -3], [4, 0.28, 3]);
    const { ramps } = measureTerraces(slab, { ...RULE, ramp: { maxHeight: 0.32, length: 1.6 } });
    expect(ramps).toHaveLength(4);
    for (const ramp of ramps) {
      let low = Infinity;
      let high = -Infinity;
      let reach = 0;
      for (let at = 0; at + 2 < ramp.points.length; at += 3) {
        low = Math.min(low, ramp.points[at + 1] ?? 0);
        high = Math.max(high, ramp.points[at + 1] ?? 0);
        reach = Math.max(
          reach,
          Math.abs(ramp.points[at] ?? 0) - 4,
          Math.abs(ramp.points[at + 2] ?? 0) - 3,
        );
      }
      expect(low).toBeCloseTo(0, 6);
      expect(high).toBeCloseTo(0.28, 2);
      expect(reach).toBeCloseTo(1.6, 1);
    }
    // Steps get no ramps unless the rule asks for them.
    expect(measureTerraces(slab, RULE).ramps).toHaveLength(0);
  });

  it('places the boxes and ramps where the building stands', () => {
    const slab = boxGeometry([-1, 0, -1], [1, 0.2, 3]);
    const terraces = measureTerraces(slab, { ...RULE, ramp: { maxHeight: 0.32, length: 1 } });
    const placed = placeTerraces(terraces, { x: 10, y: 2, z: -5, yaw: Math.PI / 2, scale: 1 });
    const floor = placed.find((part) => part.part === 'floor');
    if (floor?.solid.kind !== 'cuboid') throw new Error('No floor box.');
    // Turned a quarter: the model's +Z (its front) points along the world's +X.
    expect(floor.solid.x).toBeCloseTo(10 + 1, 1);
    expect(floor.solid.z).toBeCloseTo(-5, 1);
    expect(floor.solid.y - floor.solid.halfY).toBeCloseTo(2, 6);
    expect(floor.solid.y + floor.solid.halfY).toBeCloseTo(2.2, 2);
    expect(floor.solid.yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(placed.filter((part) => part.part === 'ramp')).toHaveLength(4);
    // And a stair wedge for the walk along each open edge, turned the same way.
    const stairs = placed.filter((part) => part.part === 'stair');
    expect(stairs).toHaveLength(4);
    for (const stair of stairs) {
      if (stair.solid.kind !== 'hull') throw new Error('A stair is a wedge.');
      const ys = Array.from(stair.solid.points).filter((_, at) => at % 3 === 1);
      expect(Math.min(...ys)).toBeCloseTo(2, 6);
      expect(Math.max(...ys)).toBeCloseTo(2.2, 2);
    }
  });
});
