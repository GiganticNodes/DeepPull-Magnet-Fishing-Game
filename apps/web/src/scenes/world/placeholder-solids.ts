import type { LakeId } from '@deeppull/game-data';

import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { MIN_HALF_THICKNESS, placeSolid } from '../../systems/collision/solid-placement.ts';
import { SHORE_SOLIDS, type SolidSize } from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import { bridgePose } from '../../systems/terrain/furniture.ts';
import { ROAD_LIFT } from '../../systems/terrain/road-mesh.ts';
import { quayBlocks, shoreProps, type ShoreKind } from '../../systems/terrain/shores.ts';
import { BRIDGE_ROAD_METERS } from '../../systems/world-layout.ts';
import type { Part } from './low-poly.ts';
import { bridgeParts, buildShoreGeometries } from './prop-geometries.ts';
import { measuredShape } from './solid-colliders.ts';
import type { PlacedSolid } from './static-solids.ts';

/**
 * The colliders of the region's placeholder structures, which stand until the Blender
 * locations replace them: the old bridge of the Village Pond road (its railings, girders,
 * abutments, and piers, so a vehicle stays on the deck and meets the stone below it), and the
 * shore of each lake (boulders, logs, bollards, and the quay of City River). Built from the
 * same parts and props the scene draws (`prop-geometries.ts`, `systems/terrain/shores.ts`), in
 * world coordinates. Off chain, presentation only.
 */

/** A part narrower than this across stands as a thin thing: a rail, a post. */
const THIN_METERS = 0.4;

/** A box part of the bridge, in the bridge's frame, as a world solid. */
function bridgeBox(
  part: Part,
  bridge: { readonly x: number; readonly z: number; readonly heading: number },
  key: string,
): PlacedSolid | undefined {
  if (part.shape !== 'box' || part.position === undefined || part.scale === undefined) {
    return undefined;
  }
  const [px, py, pz] = part.position;
  const [sx, sy, sz] = part.scale;
  const cos = Math.cos(bridge.heading);
  const sin = Math.sin(bridge.heading);
  const size: SolidSize = Math.min(sx, sz) < THIN_METERS ? 'thin' : 'bulk';
  return {
    key,
    solid: {
      kind: 'cuboid',
      x: bridge.x + px * cos + pz * sin,
      y: ROAD_LIFT + py,
      z: bridge.z - px * sin + pz * cos,
      halfX: Math.max(MIN_HALF_THICKNESS, sx / 2),
      halfY: sy / 2,
      halfZ: Math.max(MIN_HALF_THICKNESS, sz / 2),
      yaw: bridge.heading,
    },
    groups: solidGroups(size),
  };
}

/**
 * The placeholder bridge's colliders, where `Landmarks` draws it: every box part, the deck
 * included, which lies just under the road's surface and its collider.
 */
export function bridgeSolids(): PlacedSolid[] {
  const pose = bridgePose();
  if (pose === undefined) return [];
  return bridgeParts(pose.length, BRIDGE_ROAD_METERS).flatMap((part, index) => {
    const placed = bridgeBox(part, pose, `bridge:${index}`);
    return placed === undefined ? [] : [placed];
  });
}

let shoreGeometries: Readonly<Record<ShoreKind, SolidGeometry>> | undefined;

/** The placeholder shore props' triangles, built once. */
function shoreGeometryOf(kind: ShoreKind): SolidGeometry {
  shoreGeometries ??= buildShoreGeometries();
  return shoreGeometries[kind];
}

/** The colliders of a lake's placeholder shore: its solid props and its quay blocks. */
export function shoreSolids(lakeId: LakeId): PlacedSolid[] {
  const placed: PlacedSolid[] = [];
  for (const [index, prop] of shoreProps(lakeId).entries()) {
    const rule = SHORE_SOLIDS[prop.kind];
    if (rule === undefined) continue;
    const geometry = shoreGeometryOf(prop.kind);
    const shape = measuredShape(geometry, rule, () => geometry);
    if (shape === undefined) continue;
    const solid = placeSolid(shape, {
      x: prop.x,
      y: prop.y,
      z: prop.z,
      yaw: prop.heading,
      scale: prop.scale,
    });
    if (solid === undefined) continue;
    placed.push({ key: `shore:${lakeId}:${index}`, solid, groups: solidGroups(rule.size) });
  }
  // The quay is walked on: its top is a step over the bank, its side a wall to the water.
  for (const [index, block] of quayBlocks(lakeId).entries()) {
    const halfY = (block.top - block.bottom) / 2;
    placed.push({
      key: `quay:${lakeId}:${index}`,
      solid: {
        kind: 'cuboid',
        x: block.x,
        y: block.y + block.bottom + halfY,
        z: block.z,
        halfX: block.depth / 2,
        halfY,
        halfZ: block.length / 2,
        yaw: block.heading,
      },
      groups: solidGroups('bulk'),
    });
  }
  return placed;
}
