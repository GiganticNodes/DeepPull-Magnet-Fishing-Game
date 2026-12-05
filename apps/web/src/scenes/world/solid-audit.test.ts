import { describe, expect, it } from 'vitest';

import {
  AUDIT_TOLERANCE_METERS,
  drawnBounds,
  solidBounds,
  uncoveredSides,
  type DrawnPose,
} from '../../systems/collision/solid-audit.ts';
import { placeSolid, type WorldSolid } from '../../systems/collision/solid-placement.ts';
import {
  ROAD_FURNITURE_SOLIDS,
  SCATTER_SOLIDS,
  SLOT_SOLIDS,
  solidOf,
} from '../../systems/collision/solid-rules.ts';
import { CHUNK_RANGE } from '../../systems/terrain/chunks.ts';
import { roadFencePanels } from '../../systems/placement/road-fences.ts';
import { FENCE_PANEL_METERS, lampPosts, roadSigns } from '../../systems/terrain/furniture.ts';
import { groundHeight } from '../../systems/terrain/ground.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, scatterChunk } from '../../systems/terrain/scatter.ts';
import { roadEdgeDistance } from '../../systems/world-layout.ts';
import {
  buildFenceGeometry,
  buildLampPostGeometry,
  buildNarrowSignGeometry,
  buildScatterGeometries,
  buildWeightSignGeometry,
} from './prop-geometries.ts';

/**
 * Every fixed collider of the open world stands where something is drawn: each street lamp,
 * fence panel, road sign, scattered tree, and rock gets the collider its rule measures, placed
 * as `RoadSolids` and `ScatterSolids` place it, and that collider must lie inside the box of the
 * triangles drawn for the same copy (placed as `RoadFurniture`, `Landmarks`, and `ScatterField`
 * draw them). Nothing invisible stands on a road.
 */

interface Audited {
  readonly name: string;
  readonly solid: WorldSolid;
  readonly drawn: DrawnPose;
  readonly positions: Float32Array;
}

/** Ground points of a collider's footprint: its middle and the corners of its box. */
function footprint(solid: WorldSolid): { x: number; z: number }[] {
  const box = solidBounds(solid);
  const middle = { x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2 };
  return [
    middle,
    { x: box.minX, z: box.minZ },
    { x: box.minX, z: box.maxZ },
    { x: box.maxX, z: box.minZ },
    { x: box.maxX, z: box.maxZ },
  ];
}

function mustPlace(solid: WorldSolid | undefined, name: string): WorldSolid {
  if (solid === undefined) throw new Error(`${name} has no collider`);
  return solid;
}

function furnitureAudits(): Audited[] {
  const audited: Audited[] = [];
  const lamp = buildLampPostGeometry().positions;
  const lampShape = solidOf(ROAD_FURNITURE_SOLIDS.lampPost, { positions: lamp });
  if (lampShape === undefined) throw new Error('The lamp post measures no shape.');
  for (const [index, pose] of lampPosts().entries()) {
    const name = `lamp ${index}`;
    audited.push({
      name,
      solid: mustPlace(placeSolid(lampShape, { ...pose, yaw: pose.heading, scale: 1 }), name),
      drawn: { ...pose, sx: 1, sy: 1, sz: 1 },
      positions: lamp,
    });
  }
  const fence = buildFenceGeometry().positions;
  const fenceShape = solidOf(ROAD_FURNITURE_SOLIDS.fence, { positions: fence });
  if (fenceShape === undefined) throw new Error('The fence measures no shape.');
  for (const [index, panel] of roadFencePanels().entries()) {
    const name = `fence ${index}`;
    const stretch = panel.length / FENCE_PANEL_METERS;
    audited.push({
      name,
      solid: mustPlace(
        placeSolid(fenceShape, { ...panel, yaw: panel.heading, scale: 1, stretch }),
        name,
      ),
      drawn: { ...panel, sx: 1, sy: 1, sz: stretch },
      positions: fence,
    });
  }
  for (const sign of roadSigns()) {
    const weight = sign.kind === 'weightLimit';
    const positions = (weight ? buildWeightSignGeometry() : buildNarrowSignGeometry()).positions;
    const rule = SLOT_SOLIDS[weight ? 'sign-weight-limit' : 'sign-narrow-road'];
    if (rule === undefined) throw new Error('A road sign has no rule.');
    const shape = solidOf(rule, { positions });
    if (shape === undefined) throw new Error('A road sign measures no shape.');
    const name = `sign ${sign.kind} at ${sign.pose.x.toFixed(1)}`;
    audited.push({
      name,
      solid: mustPlace(placeSolid(shape, { ...sign.pose, yaw: sign.pose.heading, scale: 1 }), name),
      drawn: { ...sign.pose, sx: 1, sy: 1, sz: 1 },
      positions,
    });
  }
  return audited;
}

function scatterAudits(): Audited[] {
  const geometries = buildScatterGeometries();
  const audited: Audited[] = [];
  for (let column = CHUNK_RANGE.minColumn; column <= CHUNK_RANGE.maxColumn; column += 1) {
    for (let row = CHUNK_RANGE.minRow; row <= CHUNK_RANGE.maxRow; row += 1) {
      // The props of the chunk as the terrain places them; on the layout's ground, which only
      // moves them up or down with their collider.
      const props = scatterChunk(column, row, groundHeight);
      for (const kind of SCATTER_KINDS) {
        const rule = SCATTER_SOLIDS[kind];
        if (rule === undefined) continue;
        const positions = geometries[kind].near.positions;
        const shape = solidOf(rule, { positions });
        if (shape === undefined) throw new Error(`${kind} measures no shape.`);
        const placed = props[kind];
        for (let offset = 0; offset < placed.length; offset += SCATTER_STRIDE) {
          const pose = {
            x: placed[offset] ?? 0,
            y: placed[offset + 1] ?? 0,
            z: placed[offset + 2] ?? 0,
            yaw: placed[offset + 3] ?? 0,
            scale: placed[offset + 4] ?? 1,
          };
          const solid = placeSolid(shape, pose);
          // Too low to collide: walked and driven over.
          if (solid === undefined) continue;
          audited.push({
            name: `${kind} in chunk ${column}:${row} at ${offset}`,
            solid,
            drawn: { ...pose, heading: pose.yaw, sx: pose.scale, sy: pose.scale, sz: pose.scale },
            positions,
          });
        }
      }
    }
  }
  return audited;
}

/** The region holds thousands of props: the checks over all of them take a few seconds. */
const WHOLE_REGION_MS = 60_000;

describe(
  'the colliders of the open world match what is drawn',
  { timeout: WHOLE_REGION_MS },
  () => {
    const furniture = furnitureAudits();
    const scatter = scatterAudits();

    it('audits every lamp, fence panel, sign, tree, and rock of the region', () => {
      expect(furniture.filter((item) => item.name.startsWith('lamp')).length).toBe(
        lampPosts().length,
      );
      expect(furniture.filter((item) => item.name.startsWith('fence')).length).toBe(
        roadFencePanels().length,
      );
      expect(scatter.length).toBeGreaterThan(1000);
    });

    it('puts every collider inside the box of the triangles drawn for it', () => {
      const misses = [...furniture, ...scatter].flatMap((item) => {
        const sides = uncoveredSides(item.solid, drawnBounds(item.positions, item.drawn));
        return sides === undefined ? [] : [`${item.name}: ${sides}`];
      });
      expect(misses).toEqual([]);
    });

    it('gives every street lamp a pole-sized collider at its foot', () => {
      for (const item of furniture.filter((entry) => entry.name.startsWith('lamp'))) {
        const box = solidBounds(item.solid);
        expect(item.solid.kind, item.name).toBe('cylinder');
        expect(box.maxX - box.minX, item.name).toBeLessThanOrEqual(0.6);
        expect(box.maxZ - box.minZ, item.name).toBeLessThanOrEqual(0.6);
        const middleX = (box.minX + box.maxX) / 2;
        const middleZ = (box.minZ + box.maxZ) / 2;
        expect(Math.hypot(middleX - item.drawn.x, middleZ - item.drawn.z), item.name).toBeLessThan(
          0.35,
        );
      }
    });

    it('keeps every collider off the road surfaces', () => {
      const onRoad = [...furniture, ...scatter].flatMap((item) =>
        footprint(item.solid).some((point) => roadEdgeDistance(point.x, point.z) <= 0)
          ? [item.name]
          : [],
      );
      expect(onRoad).toEqual([]);
    });

    it('checks the audit itself: a collider larger than its drawing is caught', () => {
      const lamp = furniture[0];
      if (lamp?.solid.kind !== 'cylinder') throw new Error('No lamp.');
      const wide = { ...lamp.solid, radius: lamp.solid.radius + 1 };
      expect(uncoveredSides(wide, drawnBounds(lamp.positions, lamp.drawn))).toBeDefined();
      const moved = { ...lamp.solid, x: lamp.solid.x + 2 * AUDIT_TOLERANCE_METERS + 1 };
      expect(uncoveredSides(moved, drawnBounds(lamp.positions, lamp.drawn))).toBeDefined();
    });
  },
);
