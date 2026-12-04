import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import {
  fishingApproach,
  fishingStanceOf,
  frameOf,
  frameToWorld,
  insideOutline,
  placementWorldYaw,
  worldToFrame,
  type LocationData,
} from '../locations/location-data.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  lakeSite,
  roadEdgeDistance,
  type Place,
} from '../world-layout.ts';
import { DRESSING_BOXES } from './dressing-models.ts';
import {
  outlineGap,
  placedOutline,
  placedTriangles,
  surfacesAt,
  type GroundSpot,
  type WorldTriangles,
} from './footing.ts';
import { footingSamples, type LakeDressingPose } from './lake-dressing.ts';

/**
 * The checks that hold the lake dressing (`lake-dressing.ts`) to the shipped locations: the
 * ground, the water, the road, the fishing spot, the homes of the herds, and the placements of
 * each location's layout. Pure; the tests read the shipped files and pass them in.
 */

/** What a lake's dressing keeps clear of and stands on. */
export interface LakeSurroundings {
  readonly data: LocationData;
  /** The location's ground in the world, as the region mounts it. */
  readonly ground: WorldTriangles;
  /** The placements of the layout by name, as outlines on the ground. */
  readonly placements: readonly { readonly name: string; readonly outline: GroundSpot[] }[];
  /** Places kept free, as discs: the fishing spot, its approach, the landing, the herds. */
  readonly keepFree: readonly {
    readonly name: string;
    readonly at: Place;
    readonly radius: number;
  }[];
}

/** The placement assets passed over: grass tufts and lily pads are walked and paddled through. */
const PASSABLE_ASSETS: ReadonlySet<string> = new Set(['A-012', 'A-015']);

/** The band of a placement that takes room on the ground: trunks and bodies, not canopies. */
const PLACEMENT_BAND: readonly [number, number] = [0.05, 1.8];

/** Pieces stand at least this far inside the location's land. */
export const LAKE_EDGE_MARGIN_METERS = 3;
/** Pieces keep this far from a placement of the layout. */
export const LAKE_PLACEMENT_GAP_METERS = 0.4;
/** The ground under a piece stands at least this far above the water. */
export const LAKE_DRY_METERS = 0.15;
/** Pieces keep this far from the edge of a road surface. */
export const LAKE_ROAD_KEEP_METERS = 3;

/** How far the ground under a piece may vary, by its class. */
export function lakeSpreadOf(pose: LakeDressingPose): number {
  return DRESSING_BOXES[pose.model].kind === 'landmark' ? 1.5 : 0.6;
}

/** The surroundings of a location from its layout, its ground, and its placements' models. */
export function lakeSurroundings(
  data: LocationData,
  ground: SolidGeometry,
  models: ReadonlyMap<string, SolidGeometry>,
): LakeSurroundings {
  const frame = frameOf(data);
  const triangles = placedTriangles(ground, {
    x: frame.origin.x,
    y: 0,
    z: frame.origin.z,
    yaw: frame.heading,
    scale: 1,
  });
  const placements = data.placements.flatMap((placement, index) => {
    if (PASSABLE_ASSETS.has(placement.asset)) return [];
    const model = models.get(placement.model);
    if (model === undefined) return [];
    const at = frameToWorld(frame, placement.across, placement.toward);
    const outline = placedOutline(
      model,
      {
        x: at.x,
        y: placement.up,
        z: at.z,
        yaw: placementWorldYaw(frame, placement.rotationY),
        scale: placement.scale,
      },
      PLACEMENT_BAND[0],
      PLACEMENT_BAND[1],
    );
    return outline.length < 3 ? [] : [{ name: `${index} ${placement.slug}`, outline }];
  });
  const keepFree: { name: string; at: Place; radius: number }[] = [];
  const stance = fishingStanceOf(data);
  if (stance !== undefined) {
    keepFree.push({ name: 'fishing spot', at: { x: stance.x, z: stance.z }, radius: 5 });
  }
  const approach = fishingApproach(data, []);
  if (approach !== undefined) {
    keepFree.push({
      name: 'approach',
      at: frameToWorld(frame, approach[0], approach[1]),
      radius: 4,
    });
  }
  if (data.lakeId !== null) {
    const site = lakeSite(data.lakeId);
    keepFree.push({ name: 'landing', at: site.landing, radius: 7 });
    for (const herd of HERDS) {
      if (herd.area !== data.lakeId) continue;
      keepFree.push({
        name: `home of the ${herd.species}`,
        at: homeOf(herd),
        radius: herd.radius + 1,
      });
    }
  }
  return { data, ground: triangles, placements, keepFree };
}

/** The highest ground of the location at a point, or undefined off its ground. */
export function locationGroundAt(
  surroundings: LakeSurroundings,
  x: number,
  z: number,
): number | undefined {
  const heights = surfacesAt(surroundings.ground, x, z);
  return heights.length === 0 ? undefined : Math.max(...heights);
}

/** What is wrong with a piece where it stands, apart from the other pieces; empty when nothing. */
export function lakePieceProblems(
  surroundings: LakeSurroundings,
  pose: LakeDressingPose,
): string[] {
  const { data } = surroundings;
  const frame = frameOf(data);
  const problems: string[] = [];
  let low = Infinity;
  let high = -Infinity;
  for (const sample of footingSamples(pose.outline)) {
    const local = worldToFrame(frame, sample.x, sample.z);
    if (
      Math.hypot(local.across, local.toward) >
      LAKE_AREA_RADIUS_METERS - LAKE_EDGE_MARGIN_METERS
    ) {
      problems.push('off the land of the location');
      break;
    }
    if (insideOutline(data.water.outline, local.across, local.toward)) {
      problems.push('in the water');
      break;
    }
    if (roadEdgeDistance(sample.x, sample.z) < LAKE_ROAD_KEEP_METERS) {
      problems.push('on or beside the road');
      break;
    }
    const ground = locationGroundAt(surroundings, sample.x, sample.z);
    if (ground === undefined) {
      problems.push('off the ground');
      break;
    }
    low = Math.min(low, ground);
    high = Math.max(high, ground);
  }
  if (problems.length > 0) return problems;
  if (low < data.water.level + LAKE_DRY_METERS) problems.push(`wet footing at ${low.toFixed(2)}`);
  if (high - low > lakeSpreadOf(pose)) problems.push(`slope of ${(high - low).toFixed(2)} m`);
  for (const placement of surroundings.placements) {
    if (outlineGap(pose.outline, placement.outline) < LAKE_PLACEMENT_GAP_METERS) {
      problems.push(`against placement ${placement.name}`);
    }
  }
  for (const free of surroundings.keepFree) {
    for (const point of pose.outline) {
      if (Math.hypot(point.x - free.at.x, point.z - free.at.z) < free.radius) {
        problems.push(`in the room of the ${free.name}`);
        break;
      }
    }
  }
  return problems;
}
