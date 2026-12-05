import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKES, TOOL_CLASSES, type SpanClearance } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import {
  BRIDGE_CREEK,
  locationAvailable,
  locationPath,
  modelSlotOf,
} from '../../assets/manifest.ts';
import { parseLocation } from '../locations/location-data.ts';
import { BRIDGE_ROAD_METERS } from '../world-layout.ts';
import {
  TOW_TRUCK,
  VEHICLE_SPECS,
  type VehicleExtent,
  type VehicleShape,
} from './vehicle-specs.ts';

/**
 * The Bridge Creek bridge carries every vehicle with room to spare (bug 31: its deck was barely
 * as wide as the starter car and its portal lower than every roof): the roadway the asset
 * pipeline measured on the bridge model, against the vehicles' own extent, mirrors and roof loads
 * included, and the road that runs onto it.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** Room left on each side of the widest vehicle between the guardrails, in meters. */
const SIDE_ROOM_METERS = 0.75;
/** Room left over the tallest vehicle under the portal bracing, in meters. */
const HEAD_ROOM_METERS = 0.4;
/** The road over the span may rise or fall at most this much between two profile samples. */
const MAX_PROFILE_STEP_METERS = 0.1;

/**
 * Every vehicle that may stand on the bridge: the driven classes (the chain lets classes 1 to 3
 * reach Village Pond, PRD 5.1, but nothing off the chain keeps the crane truck off the bridge)
 * and the tow truck that brings a vehicle home from the pond.
 */
const VEHICLES: readonly (readonly [string, VehicleShape & VehicleExtent])[] = [
  ...TOOL_CLASSES.map((toolClass) => [`class ${toolClass}`, VEHICLE_SPECS[toolClass]] as const),
  ['tow truck', TOW_TRUCK],
];

function shippedClearance(): {
  readonly clearance: SpanClearance;
  readonly profile: readonly (readonly [number, number])[];
} {
  const raw = JSON.parse(
    readFileSync(path.join(PUBLIC, locationPath(BRIDGE_CREEK)), 'utf8'),
  ) as unknown;
  const span = parseLocation(raw, BRIDGE_CREEK).span;
  if (span === null) throw new Error('Bridge Creek ships its span.');
  return span;
}

describe('the Bridge Creek bridge', () => {
  it('lets the pond road carry the light classes and the heavy truck, not the crane truck', () => {
    expect(LAKES.find((lake) => lake.id === 1)?.toolClasses).toEqual([1, 2, 3]);
  });

  it.skipIf(!locationAvailable(BRIDGE_CREEK))(
    'is wider than every vehicle over its mirrors with room each side, and than its road',
    () => {
      const { clearance } = shippedClearance();
      for (const [name, vehicle] of VEHICLES) {
        expect(clearance.width, name).toBeGreaterThanOrEqual(
          vehicle.overallWidth + 2 * SIDE_ROOM_METERS,
        );
      }
      expect(clearance.width).toBeGreaterThanOrEqual(BRIDGE_ROAD_METERS);
    },
  );

  it.skipIf(!locationAvailable(BRIDGE_CREEK))(
    'clears the roof of every vehicle under its portal bracing',
    () => {
      const { clearance } = shippedClearance();
      for (const [name, vehicle] of VEHICLES) {
        expect(clearance.height, name).toBeGreaterThanOrEqual(
          vehicle.overallHeight + HEAD_ROOM_METERS,
        );
      }
    },
  );

  it.skipIf(!locationAvailable(BRIDGE_CREEK))(
    'meets the road at both ends and carries it onto the deck without a step',
    () => {
      const { clearance, profile } = shippedClearance();
      // Both ends meet the region road (height 0) where the ribbon ends square at the span.
      expect(Math.abs(profile[0]?.[1] ?? 1)).toBeLessThan(0.02);
      expect(Math.abs(profile.at(-1)?.[1] ?? 1)).toBeLessThan(0.02);
      for (let index = 1; index < profile.length; index += 1) {
        const [t0, u0] = profile[index - 1] ?? [0, 0];
        const [t1, u1] = profile[index] ?? [0, 0];
        expect(Math.abs(u1 - u0), `toward ${t0} to ${t1}`).toBeLessThanOrEqual(
          MAX_PROFILE_STEP_METERS,
        );
      }
      // The deck is level with the road on it from end to end, and the approaches reach it.
      for (const [toward, up] of profile) {
        if (toward < clearance.from - 1.5 || toward > clearance.to + 1.5) continue;
        expect(up, `toward ${toward}`).toBeCloseTo(clearance.deckTop, 2);
      }
    },
  );

  it.each(VEHICLES)('knows how far %s reaches over its mirrors and roof load', async (_, shape) => {
    const slot = modelSlotOf(shape.slot);
    const file = path.join(PUBLIC, slot.path);
    if (!slot.available || !existsSync(file)) return;
    const { positions } = await glbGeometry(readFileSync(file));
    let width = 0;
    let top = Number.NEGATIVE_INFINITY;
    for (let at = 0; at + 2 < positions.length; at += 3) {
      width = Math.max(width, 2 * Math.abs(positions[at] ?? 0));
      top = Math.max(top, positions[at + 1] ?? 0);
    }
    expect(shape.overallWidth).toBeGreaterThanOrEqual(width - 0.005);
    expect(shape.overallWidth).toBeLessThan(width + 0.05);
    expect(shape.overallHeight).toBeGreaterThanOrEqual(top - 0.005);
    expect(shape.overallHeight).toBeLessThan(top + 0.05);
  });
});
