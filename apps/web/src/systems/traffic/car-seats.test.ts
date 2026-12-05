import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { TRAFFIC_MODELS, TRAFFIC_CAR_SPECS, type TrafficModelId } from './car-models.ts';
import { CAR_SEATS, GRIP_ANGLE_RADIANS, seatOf, wheelGrips } from './car-seats.ts';

/**
 * The seats of every ambient car against its shipped model: the cushion under each seated hip,
 * the roof over the heads, and the steering wheel's rim on the driver's side only (left hand
 * drive, as the keep right traffic).
 */

interface Triangles {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

/** The tallest headrest stands this high over a seated hip, in meters (the sedan's, 0.65). */
const HEADREST_TOP = 0.66;

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const MODELS = new Map<TrafficModelId, Triangles>();

beforeAll(async () => {
  for (const slot of TRAFFIC_MODELS) {
    const file = readFileSync(path.join(PUBLIC, modelSlotOf(slot).path));
    const { positions, indices } = await glbGeometry(new Uint8Array(file));
    MODELS.set(slot, { positions, indices: indices ?? [] });
  }
});

function model(slot: TrafficModelId): Triangles {
  const found = MODELS.get(slot);
  if (found === undefined) throw new Error(`No geometry for ${slot}.`);
  return found;
}

/** Heights where a vertical line through (x, z) meets the model's surfaces, lowest first. */
function heightsAt({ positions, indices }: Triangles, x: number, z: number): number[] {
  const heights: number[] = [];
  const at = (corner: number, axis: number) => positions[(indices[corner] ?? 0) * 3 + axis] ?? 0;
  for (let corner = 0; corner + 2 < indices.length; corner += 3) {
    const ax = at(corner, 0);
    const az = at(corner, 2);
    const bx = at(corner + 1, 0);
    const bz = at(corner + 1, 2);
    const cx = at(corner + 2, 0);
    const cz = at(corner + 2, 2);
    const area = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(area) < 1e-12) continue;
    const a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / area;
    const b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / area;
    const c = 1 - a - b;
    if (a < 0 || b < 0 || c < 0) continue;
    heights.push(a * at(corner, 1) + b * at(corner + 1, 1) + c * at(corner + 2, 1));
  }
  return heights.sort((p, q) => p - q);
}

/** Vertices of the model on the rim of a ring centered at (x, y, z) facing along Z. */
function rimVertices({ positions }: Triangles, x: number, y: number, z: number, radius: number) {
  let count = 0;
  for (let at = 0; at + 2 < positions.length; at += 3) {
    const dz = (positions[at + 2] ?? 0) - z;
    if (Math.abs(dz) > 0.04) continue;
    const around = Math.hypot((positions[at] ?? 0) - x, (positions[at + 1] ?? 0) - y);
    if (Math.abs(around - radius) < 0.025) count += 1;
  }
  return count;
}

describe('car seats', () => {
  it('has a seat layout for every traffic model', () => {
    for (const slot of TRAFFIC_MODELS) expect(CAR_SEATS[slot]).toBeDefined();
  });

  it.each(TRAFFIC_MODELS)('seats the driver of %s on the left, at the wheel', (slot) => {
    const { driver, wheel } = CAR_SEATS[slot];
    expect(driver.x).toBeGreaterThan(0);
    expect(wheel.x).toBeGreaterThan(0);
    expect(Math.abs(wheel.x - driver.x)).toBeLessThan(0.1);
    // The wheel stands ahead of the hip and above it, inside the body.
    expect(wheel.z - driver.z).toBeGreaterThan(0.15);
    expect(wheel.z - driver.z).toBeLessThan(0.5);
    expect(wheel.y - driver.y).toBeGreaterThan(0.3);
    expect(wheel.y - driver.y).toBeLessThan(0.7);
    expect(driver.x + 0.25).toBeLessThan(TRAFFIC_CAR_SPECS[slot].halfWidth);
  });

  it.each(TRAFFIC_MODELS)(
    'finds the rim of the steering wheel of %s on the driver side only',
    (slot) => {
      const { wheel } = CAR_SEATS[slot];
      const triangles = model(slot);
      const driverSide = rimVertices(triangles, wheel.x, wheel.y, wheel.z, wheel.radius);
      expect(driverSide).toBeGreaterThan(24);
      // Across the cab only stray dashboard vertices happen to lie on such a circle.
      expect(rimVertices(triangles, -wheel.x, wheel.y, wheel.z, wheel.radius)).toBeLessThan(
        driverSide / 4,
      );
    },
  );

  it.each(TRAFFIC_MODELS)('puts a cushion under both front hips of %s', (slot) => {
    for (const role of ['driver', 'passenger'] as const) {
      const hip = seatOf(CAR_SEATS[slot], role);
      const below = heightsAt(model(slot), hip.x, hip.z).filter((height) => height < hip.y);
      const cushion = below.at(-1);
      expect(cushion, `${slot} ${role}`).toBeDefined();
      expect(hip.y - (cushion ?? 0)).toBeGreaterThan(0.06);
      expect(hip.y - (cushion ?? 0)).toBeLessThan(0.14);
    }
  });

  it.each(TRAFFIC_MODELS)('keeps the roof of %s over the seated heads', (slot) => {
    const seats = CAR_SEATS[slot];
    for (const role of ['driver', 'passenger'] as const) {
      const hip = seatOf(seats, role);
      // The crown's footprint (the head leans back of the hip in the drive pose), from the
      // headrest to the forehead. The headrest
      // itself stays lower than this over the hip.
      for (let dz = -0.1; dz <= 0.021; dz += 0.03) {
        for (let dx = -0.08; dx <= 0.08; dx += 0.08) {
          const above = heightsAt(model(slot), hip.x + dx, hip.z + dz).filter(
            (height) => height > hip.y + HEADREST_TOP,
          );
          expect(above[0] ?? Infinity, `${slot} ${role} ${dx} ${dz}`).toBeGreaterThanOrEqual(
            seats.roof,
          );
        }
      }
    }
  });

  it('holds the rim level with the hub, the left hand on the left', () => {
    const wheel = CAR_SEATS['ambient-car-1'].wheel;
    const [left, right] = wheelGrips(wheel);
    expect(left.x).toBeGreaterThan(wheel.x);
    expect(right.x).toBeLessThan(wheel.x);
    expect(left.y).toBeCloseTo(right.y, 6);
    expect(left.y).toBeCloseTo(wheel.y + wheel.radius * Math.cos(GRIP_ANGLE_RADIANS), 9);
    expect(Math.hypot(left.x - wheel.x, left.y - wheel.y)).toBeCloseTo(wheel.radius, 6);
  });

  it('mirrors the passenger across the middle', () => {
    const seats = CAR_SEATS['ambient-car-3'];
    expect(seatOf(seats, 'passenger')).toEqual({
      x: -seats.driver.x,
      y: seats.driver.y,
      z: seats.driver.z,
    });
  });
});
