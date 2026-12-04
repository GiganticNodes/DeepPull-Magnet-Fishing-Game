import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE, LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { lakeLocation, locationAvailable } from '../../assets/manifest.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { lakeFrame, parseLocation, worldToFrame } from '../locations/location-data.ts';
import { lakeSite } from '../world-layout.ts';
import { isWorldScenery } from './dressing-models.ts';
import { outlineGap } from './footing.ts';
import {
  lakePieceProblems,
  lakeSurroundings,
  locationGroundAt,
  type LakeSurroundings,
} from './lake-dressing-audit.ts';
import {
  LAKE_DRESSING,
  lakeDressingPoses,
  standOnGround,
  waterfallPlace,
} from './lake-dressing.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

describe('the dressing of the lake shores', () => {
  it('dresses every lake with scenery only', () => {
    for (const lakeId of LAKE_IDS) {
      expect(LAKE_DRESSING[lakeId].length, `lake ${lakeId}`).toBeGreaterThanOrEqual(20);
      for (const spot of LAKE_DRESSING[lakeId]) expect(isWorldScenery(spot.model)).toBe(true);
    }
  });

  it('puts each landmark at its lake', () => {
    const has = (lakeId: LakeId, model: string) =>
      LAKE_DRESSING[lakeId].some((spot) => spot.model === model);
    expect(has(LAKE.forestLake, 'waterfall')).toBe(true);
    expect(has(LAKE.cityRiver, 'lighthouse')).toBe(true);
    expect(has(LAKE.quarryLake, 'quarry-structures')).toBe(true);
    expect(has(LAKE.quarryLake, 'rails')).toBe(true);
    expect(has(LAKE.villagePond, 'canoe')).toBe(true);
    expect(has(LAKE.forestLake, 'canoe')).toBe(true);
  });

  it('keeps the pieces of a lake apart from each other', () => {
    for (const lakeId of LAKE_IDS) {
      const poses = lakeDressingPoses(lakeId);
      for (const [index, pose] of poses.entries()) {
        for (const other of poses.slice(index + 1)) {
          expect(
            outlineGap(pose.outline, other.outline),
            `${lakeId} ${pose.model} and ${other.model}`,
          ).toBeGreaterThanOrEqual(0.3);
        }
      }
    }
  });

  it('sounds the waterfall where it stands, on the far side of Forest Lake', () => {
    const place = waterfallPlace();
    expect(place).toBeDefined();
    if (place === undefined) return;
    const local = worldToFrame(lakeFrame(LAKE.forestLake), place.x, place.z);
    expect(local.toward).toBeGreaterThan(lakeSite(LAKE.forestLake).size / 2);
    expect(Math.abs(local.across)).toBeLessThan(10);
  });

  it('stands each piece at the lowest ground under it, and leaves out one without ground', () => {
    const poses = lakeDressingPoses(LAKE.villagePond).slice(0, 2);
    const first = poses[0];
    if (first === undefined) throw new Error('No pieces.');
    // A ground that falls toward +x: the piece stands at the height of its lowest corner.
    const pieces = standOnGround(poses, (x) => 10 - (x - first.x) * 0.1);
    const lowest = Math.min(...first.outline.map((point) => 10 - (point.x - first.x) * 0.1));
    expect(pieces[0]?.y).toBeCloseTo(lowest, 5);
    expect(standOnGround(poses, () => undefined)).toEqual([]);
  });
});

const shipped = LAKE_IDS.every((lakeId) => locationAvailable(lakeLocation(lakeId)));

describe.skipIf(!shipped)('the dressing of the lake shores on the shipped locations', () => {
  const surroundings = new Map<LakeId, LakeSurroundings>();

  beforeAll(async () => {
    const models = new Map<string, SolidGeometry>();
    for (const lakeId of LAKE_IDS) {
      const slug = lakeLocation(lakeId);
      const data = parseLocation(
        JSON.parse(readFileSync(path.join(PUBLIC, 'assets', 'locations', `${slug}.json`), 'utf8')),
        slug,
      );
      for (const placement of data.placements) {
        if (models.has(placement.model)) continue;
        models.set(
          placement.model,
          await glbGeometry(readFileSync(path.join(PUBLIC, placement.model))),
        );
      }
      const ground = await glbGeometry(readFileSync(path.join(PUBLIC, data.groundModel)));
      surroundings.set(lakeId, lakeSurroundings(data, ground, models));
    }
  }, 120_000);

  it('stands every piece on dry, nearly level ground of its location, off the water and the road', () => {
    for (const lakeId of LAKE_IDS) {
      const around = surroundings.get(lakeId);
      if (around === undefined) throw new Error(`No surroundings of lake ${lakeId}.`);
      for (const pose of lakeDressingPoses(lakeId)) {
        expect(lakePieceProblems(around, pose), `${lakeId} ${pose.model}`).toEqual([]);
      }
    }
  });

  it('finds ground under every piece, as the mounted location does', () => {
    for (const lakeId of LAKE_IDS) {
      const around = surroundings.get(lakeId);
      if (around === undefined) throw new Error(`No surroundings of lake ${lakeId}.`);
      const poses = lakeDressingPoses(lakeId);
      const pieces = standOnGround(poses, (x, z) => locationGroundAt(around, x, z));
      expect(pieces.length, `lake ${lakeId}`).toBe(poses.length);
      for (const piece of pieces) {
        expect(piece.y, `${lakeId} ${piece.model}`).toBeGreaterThan(around.data.water.level);
      }
    }
  });
});
