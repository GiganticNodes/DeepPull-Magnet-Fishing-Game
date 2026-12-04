import { describe, expect, it } from 'vitest';

import { lakeFrame, worldToFrame, type SectionPoint } from './location-data.ts';
import {
  ARC_STEP_METERS,
  buildChannelGround,
  buildChannelWater,
  stripStart,
  taperAt,
  waterSpan,
  type ChannelStrip,
} from './channel-mesh.ts';

/** The City River cross section of its layout (toward, up). */
const RIVER: readonly SectionPoint[] = [
  [-24.98, 0],
  [-18.98, 0],
  [-18.98, -1.6],
  [-16.58, -4],
  [17.6414, -4],
  [22, -0.49],
  [24.16, 1.2495],
  [24.4, 1.37],
  [36, 1.33],
  [42, 0],
  [48, 0],
];

const STRIP: ChannelStrip = {
  frame: lakeFrame(3),
  section: RIVER,
  side: 1,
  innerRadius: 75,
  length: 640,
  step: 6,
  taper: 40,
};

interface FramePointOf {
  readonly across: number;
  readonly toward: number;
}

/** How close a triangle comes to the frame origin, on the ground (0 when it covers it). */
function distanceToTriangle(a: FramePointOf, b: FramePointOf, c: FramePointOf): number {
  const side = (p: FramePointOf, q: FramePointOf) =>
    (q.across - p.across) * -p.toward - (q.toward - p.toward) * -p.across;
  const d1 = side(a, b);
  const d2 = side(b, c);
  const d3 = side(c, a);
  if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return 0;
  const toSegment = (p: FramePointOf, q: FramePointOf) => {
    const dx = q.across - p.across;
    const dz = q.toward - p.toward;
    const length = dx * dx + dz * dz;
    const t =
      length === 0 ? 0 : Math.min(1, Math.max(0, -(p.across * dx + p.toward * dz) / length));
    return Math.hypot(p.across + dx * t, p.toward + dz * t);
  };
  return Math.min(toSegment(a, b), toSegment(b, c), toSegment(c, a));
}

/** The frame points of the vertices of a mesh. */
function framePoints(positions: Float32Array): { across: number; toward: number; up: number }[] {
  const points = [];
  for (let offset = 0; offset < positions.length; offset += 3) {
    const local = worldToFrame(STRIP.frame, positions[offset] ?? 0, positions[offset + 2] ?? 0);
    points.push({ ...local, up: positions[offset + 1] ?? 0 });
  }
  return points;
}

describe('channel strips', () => {
  it('start on the circle of the location disc, so the ground meets it without overlap', () => {
    expect(stripStart(75, 0)).toBe(75);
    expect(stripStart(75, 48)).toBeCloseTo(Math.sqrt(75 ** 2 - 48 ** 2), 9);
    expect(stripStart(0, 10)).toBe(0);
    const points = framePoints(buildChannelGround(STRIP).positions);
    for (const point of points) {
      expect(Math.hypot(point.across, point.toward)).toBeGreaterThanOrEqual(75 - 1e-3);
      expect(point.across).toBeLessThanOrEqual(640 + 1e-3);
    }
    // The inner row lies on the circle at every line of the cross section, and between them.
    const inner = new Set(
      points
        .filter((point) => Math.abs(Math.hypot(point.across, point.toward) - 75) < 1e-3)
        .map((point) => point.toward.toFixed(2)),
    );
    for (const [toward] of RIVER) expect(inner.has(toward.toFixed(2))).toBe(true);
    expect(inner.size).toBeGreaterThan(RIVER.length + 60);
  });

  it('never reach into the disc, where the location draws its own ground and water', () => {
    // The first row follows the circle in steps of at most 1 m: a chord of that arc lies less
    // than 2 mm inside it.
    const sag = 75 * (1 - Math.cos(ARC_STEP_METERS / 75 / 2));
    expect(sag).toBeLessThan(0.002);
    for (const strip of [STRIP, { ...STRIP, side: -1 as const }]) {
      for (const mesh of [buildChannelGround(strip), buildChannelWater(strip, -0.5)]) {
        const points = framePoints(mesh.positions);
        let nearest = Infinity;
        for (let corner = 0; corner + 2 < points.length; corner += 3) {
          const [a, b, c] = [points[corner], points[corner + 1], points[corner + 2]];
          if (a === undefined || b === undefined || c === undefined) continue;
          nearest = Math.min(nearest, distanceToTriangle(a, b, c));
        }
        expect(nearest).toBeGreaterThanOrEqual(75 - sag - 1e-6);
      }
    }
    // The creek, as narrow as it is, keeps out of the disc of Bridge Creek too.
    const creek: ChannelStrip = {
      ...STRIP,
      section: [
        [-5, 0],
        [-3, -0.13],
        [0, -1.35],
        [3, -0.13],
        [5, 0],
      ],
      length: 440,
    };
    const ground = framePoints(buildChannelGround(creek).positions);
    for (let corner = 0; corner + 2 < ground.length; corner += 3) {
      const [a, b, c] = [ground[corner], ground[corner + 1], ground[corner + 2]];
      if (a === undefined || b === undefined || c === undefined) continue;
      expect(distanceToTriangle(a, b, c)).toBeGreaterThanOrEqual(75 - sag - 1e-6);
    }
  });

  it('copy the cross section and rise to the banks over the taper', () => {
    const points = framePoints(buildChannelGround(STRIP).positions);
    const bed = points.filter((point) => point.across < 500);
    expect(Math.min(...bed.map((point) => point.up))).toBeCloseTo(-4, 6);
    const end = points.filter((point) => point.across > 640 - 1e-3);
    for (const point of end) expect(point.up).toBeCloseTo(0, 9);
    expect(taperAt(STRIP, 100)).toBe(1);
    expect(taperAt(STRIP, 640)).toBe(0);
    // The banks stay level with the region at both edges.
    for (const point of points.filter((p) => p.toward < -24.9 || p.toward > 47.9)) {
      expect(point.up).toBe(0);
    }
  });

  it('run the other way for side -1', () => {
    const points = framePoints(buildChannelGround({ ...STRIP, side: -1 }).positions);
    for (const point of points) expect(point.across).toBeLessThan(-50);
  });

  it('hold their water between the banks of the cross section', () => {
    const span = waterSpan(RIVER, -0.5);
    expect(span?.[0]).toBeCloseTo(-18.98, 6);
    expect(span?.[1]).toBeCloseTo(21.99, 2);
    expect(waterSpan(RIVER, -5)).toBeUndefined();
    const water = framePoints(buildChannelWater(STRIP, -0.5).positions);
    for (const point of water) {
      expect(point.up).toBe(-0.5);
      expect(point.toward).toBeGreaterThanOrEqual(-18.98 - 1e-3);
      expect(point.toward).toBeLessThanOrEqual(22);
    }
    // Flat normals face up.
    const normals = buildChannelWater(STRIP, -0.5).normals;
    for (let offset = 1; offset < normals.length; offset += 3)
      expect(normals[offset]).toBeCloseTo(1, 9);
  });
});
