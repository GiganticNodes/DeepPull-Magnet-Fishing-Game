import { describe, expect, it } from 'vitest';

import {
  CRUISING_RANGE_METERS,
  ON_FOOT_RANGE_METERS,
  PARKED_RANGE_METERS,
  clampViewCenter,
  createMapView,
  createPoint,
  followRange,
  minimapRange,
  panBy,
  rotationForHeading,
  screenAngleOf,
  screenToWorld,
  viewMatrix,
  worldToScreen,
  zoomAbout,
  type MapView,
} from './map-view.ts';

function view(overrides: Partial<MapView> = {}): MapView {
  return { ...createMapView(), cx: 100, cz: -50, scale: 2, width: 200, height: 160, ...overrides };
}

/** Where a world point lands through the canvas matrix. */
function throughMatrix(matrix: Float64Array, x: number, z: number): [number, number] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = matrix;
  return [a * x + c * z + e, b * x + d * z + f];
}

describe('map view transforms', () => {
  it('puts the center in the middle and north up on an unturned map', () => {
    const map = view();
    const point = worldToScreen(map, 100, -50, createPoint());
    expect(point).toEqual({ x: 100, y: 80 });
    // 10 m north (-Z) is 20 px up; 10 m east (+X) is 20 px right.
    expect(worldToScreen(map, 100, -60, createPoint())).toEqual({ x: 100, y: 60 });
    expect(worldToScreen(map, 110, -50, createPoint())).toEqual({ x: 120, y: 80 });
  });

  it('turns clockwise with the rotation', () => {
    const map = view({ rotation: Math.PI / 2 });
    // A quarter turn clockwise: north (up) goes to the right.
    const north = worldToScreen(map, 100, -60, createPoint());
    expect(north.x).toBeCloseTo(120);
    expect(north.y).toBeCloseTo(80);
  });

  it('inverts exactly for any rotation and scale', () => {
    for (const rotation of [0, 0.4, -2.1, Math.PI]) {
      const map = view({ rotation, scale: 0.7 });
      const screen = worldToScreen(map, 37, 12, createPoint());
      const world = screenToWorld(map, screen.x, screen.y, createPoint());
      expect(world.x).toBeCloseTo(37, 9);
      expect(world.y).toBeCloseTo(12, 9);
    }
  });

  it('gives the canvas matrix that matches worldToScreen', () => {
    const map = view({ rotation: 1.1, scale: 0.35 });
    const matrix = viewMatrix(map, new Float64Array(6));
    for (const [x, z] of [
      [0, 0],
      [250, -800],
      [-40, 90],
    ] as const) {
      const expected = worldToScreen(map, x, z, createPoint());
      const [sx, sy] = throughMatrix(matrix, x, z);
      expect(sx).toBeCloseTo(expected.x, 9);
      expect(sy).toBeCloseTo(expected.y, 9);
    }
  });

  it('puts the camera heading at the top of the minimap', () => {
    for (const heading of [0, 0.7, Math.PI / 2, -2.5, Math.PI]) {
      const map = view({ rotation: rotationForHeading(heading) });
      const ahead = worldToScreen(
        map,
        map.cx + Math.sin(heading) * 10,
        map.cz + Math.cos(heading) * 10,
        createPoint(),
      );
      expect(ahead.x).toBeCloseTo(map.width / 2, 9);
      expect(ahead.y).toBeCloseTo(map.height / 2 - 20, 9);
      // And an arrow with that heading points straight up.
      const angle = screenAngleOf(heading, map.rotation);
      expect(Math.sin(angle)).toBeCloseTo(0, 9);
      expect(Math.cos(angle)).toBeCloseTo(1, 9);
    }
  });

  it('points an arrow the way its heading goes on screen', () => {
    for (const rotation of [0, 0.9]) {
      const map = view({ rotation });
      const heading = 2.2;
      const ahead = worldToScreen(
        map,
        map.cx + Math.sin(heading),
        map.cz + Math.cos(heading),
        createPoint(),
      );
      const angle = screenAngleOf(heading, rotation);
      // Clockwise from up: (sin, -cos) on screen.
      const dx = ahead.x - map.width / 2;
      const dy = ahead.y - map.height / 2;
      const length = Math.hypot(dx, dy);
      expect(dx / length).toBeCloseTo(Math.sin(angle), 9);
      expect(dy / length).toBeCloseTo(-Math.cos(angle), 9);
    }
  });

  it('zooms about a pixel and keeps the point under it', () => {
    const map = view({ rotation: 0.3 });
    const before = screenToWorld(map, 30, 40, createPoint());
    const bx = before.x;
    const bz = before.y;
    zoomAbout(map, 3, 30, 40, 0.1, 10, createPoint());
    expect(map.scale).toBeCloseTo(6);
    const after = screenToWorld(map, 30, 40, createPoint());
    expect(after.x).toBeCloseTo(bx, 9);
    expect(after.y).toBeCloseTo(bz, 9);
    zoomAbout(map, 100, 30, 40, 0.1, 10, createPoint());
    expect(map.scale).toBe(10);
  });

  it('pans with a drag and clamps the center to bounds', () => {
    const map = view();
    panBy(map, 20, 0);
    // Dragging the land right shows what lies west.
    expect(map.cx).toBeCloseTo(90);
    clampViewCenter(map, { minX: 95, maxX: 200, minZ: -40, maxZ: 0 });
    expect(map.cx).toBe(95);
    expect(map.cz).toBe(-40);
  });
});

describe('minimap zoom', () => {
  it('is close on foot and opens up with the speed at the wheel', () => {
    expect(minimapRange(5, false)).toBe(ON_FOOT_RANGE_METERS);
    expect(minimapRange(0, true)).toBe(PARKED_RANGE_METERS);
    expect(minimapRange(60, true)).toBe(CRUISING_RANGE_METERS);
    expect(minimapRange(-60, true)).toBe(CRUISING_RANGE_METERS);
    const slow = minimapRange(5, true);
    const fast = minimapRange(18, true);
    expect(slow).toBeGreaterThan(PARKED_RANGE_METERS);
    expect(fast).toBeGreaterThan(slow);
    expect(minimapRange(Number.NaN, true)).toBe(PARKED_RANGE_METERS);
  });

  it('follows the target smoothly and starts on it', () => {
    expect(followRange(Number.NaN, 200, 0)).toBe(200);
    const step = followRange(100, 200, 0.1);
    expect(step).toBeGreaterThan(100);
    expect(step).toBeLessThan(200);
    expect(followRange(100, 200, 100)).toBeCloseTo(200);
  });
});
