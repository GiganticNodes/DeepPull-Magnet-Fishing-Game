import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf, type ModelSlotId } from '../../assets/manifest.ts';
import {
  buildFenceGeometry,
  buildLampPostGeometry,
  buildNarrowSignGeometry,
  buildScatterGeometries,
  buildWeightSignGeometry,
} from '../../scenes/world/prop-geometries.ts';
import { SCATTER_KINDS } from '../terrain/scatter.ts';
import {
  BUMPER_BAND,
  BUMPER_TOLERANCE_METERS,
  bumperOverhang,
  distanceOutside,
} from './solid-audit.ts';
import { ROAD_FURNITURE_SOLIDS, SCATTER_SOLIDS, SLOT_SOLIDS, solidOf } from './solid-rules.ts';
import type { SolidGeometry } from './solid-shapes.ts';
import { boxGeometry, cylinderGeometry, joinGeometry } from './test-geometry.ts';

/**
 * No prop collider stands where nothing is drawn at the heights a vehicle's hull or a walker
 * meets it (`BUMPER_BAND`). Bug 96: a junction signpost collided as the box of its arms from the
 * ground up, so the pickup crashed into the empty space under the arms beside the post, on the
 * paved corner of Town's square. Every solid model of the region is checked: the shipped models
 * (read from `apps/web/public/assets`, skipped while a model is not built) and the placeholder
 * meshes the scene draws without them.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** The shipped file of a model slot, or undefined while the pipeline has not written it. */
async function shipped(id: ModelSlotId): Promise<SolidGeometry | undefined> {
  const slot = modelSlotOf(id);
  if (!slot.available) return undefined;
  try {
    return await glbGeometry(readFileSync(path.join(PUBLIC, slot.path)));
  } catch {
    return undefined;
  }
}

/** The overhang of a rule's collider over a model's drawing, in meters, rounded for a report. */
function overhangOf(
  name: string,
  rule: Parameters<typeof solidOf>[0],
  geometry: SolidGeometry,
): string | undefined {
  const shape = solidOf(rule, geometry);
  if (shape === undefined) return undefined;
  const overhang = bumperOverhang(shape, geometry);
  if (overhang === undefined) return `${name}: nothing drawn in the bumper band`;
  return overhang > BUMPER_TOLERANCE_METERS
    ? `${name}: ${overhang.toFixed(2)} m past the drawing`
    : undefined;
}

describe('the bumper band check', () => {
  it('finds a point outside a convex outline and none inside', () => {
    const square = [
      { x: -1, z: -1 },
      { x: 1, z: -1 },
      { x: 1, z: 1 },
      { x: -1, z: 1 },
    ];
    expect(distanceOutside({ x: 0, z: 0 }, square)).toBe(0);
    expect(distanceOutside({ x: 2, z: 0 }, square)).toBeCloseTo(1, 6);
    // The same outline the other way round.
    expect(distanceOutside({ x: 0, z: 0 }, [...square].reverse())).toBeGreaterThan(0);
  });

  it('catches the box of a signpost whose arms reach out over the ground', () => {
    // A post of 11 cm on a small footing, and an arm board 0.9 m long at 1.73 to 1.84 m.
    const signpost = joinGeometry(
      boxGeometry([-0.15, 0, -0.15], [0.15, 0.2, 0.15]),
      boxGeometry([-0.055, 0, -0.055], [0.055, 2.56, 0.055]),
      boxGeometry([-0.014, 1.73, 0.055], [0.014, 1.84, 0.95]),
    );
    const box = solidOf({ shape: 'box', band: [0.2, 2.0], size: 'thin' }, signpost);
    if (box === undefined) throw new Error('No box.');
    expect(bumperOverhang(box, signpost)).toBeGreaterThan(0.7);
    const post = SLOT_SOLIDS['sign-direction'];
    if (post === undefined) throw new Error('The signpost has no rule.');
    const shape = solidOf(post, signpost);
    if (shape === undefined) throw new Error('No post.');
    expect(shape.kind).toBe('cylinder');
    expect(bumperOverhang(shape, signpost)).toBeLessThanOrEqual(BUMPER_TOLERANCE_METERS);
  });

  it('leaves a collider that stays above the band alone', () => {
    const awning = joinGeometry(
      cylinderGeometry(0, 0, 0.05, 0, 2.4),
      boxGeometry([-1, 2.0, -1], [1, 2.4, 1]),
    );
    const high = {
      kind: 'box',
      minX: -1,
      maxX: 1,
      minZ: -1,
      maxZ: 1,
      bottom: 2,
      top: 2.4,
    } as const;
    expect(bumperOverhang(high, awning)).toBe(0);
    expect(BUMPER_BAND[1]).toBeGreaterThanOrEqual(1.4);
  });
});

describe('no prop collider stands where nothing is drawn at bumper height', () => {
  it('holds for the placeholder meshes of the road furniture and the scatter', () => {
    const misses: string[] = [];
    const add = (miss: string | undefined) => {
      if (miss !== undefined) misses.push(miss);
    };
    add(overhangOf('lamp post', ROAD_FURNITURE_SOLIDS.lampPost, buildLampPostGeometry()));
    add(overhangOf('fence', ROAD_FURNITURE_SOLIDS.fence, buildFenceGeometry()));
    const weight = SLOT_SOLIDS['sign-weight-limit'];
    const narrow = SLOT_SOLIDS['sign-narrow-road'];
    if (weight === undefined || narrow === undefined) throw new Error('A road sign has no rule.');
    add(overhangOf('weight limit sign', weight, buildWeightSignGeometry()));
    add(overhangOf('narrow road sign', narrow, buildNarrowSignGeometry()));
    const scatter = buildScatterGeometries();
    for (const kind of SCATTER_KINDS) {
      const rule = SCATTER_SOLIDS[kind];
      if (rule !== undefined) add(overhangOf(kind, rule, scatter[kind].near));
    }
    expect(misses).toEqual([]);
  });

  it('holds for every shipped solid model', async () => {
    const misses: string[] = [];
    for (const [id, rule] of Object.entries(SLOT_SOLIDS) as [
      ModelSlotId,
      NonNullable<(typeof SLOT_SOLIDS)[ModelSlotId]>,
    ][]) {
      const geometry = await shipped(id);
      if (geometry === undefined) continue;
      const miss = overhangOf(id, rule, geometry);
      if (miss !== undefined) misses.push(miss);
    }
    expect(misses).toEqual([]);
  });
});
