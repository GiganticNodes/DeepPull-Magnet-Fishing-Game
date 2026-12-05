import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import {
  BENCH_POSES,
  FUEL_PUMP_POSES,
  LAMP_POSES,
  TOWN_BUILDINGS,
  TOWN_CHARACTER_POSES,
  TOWN_PARKING,
  TOWN_SPAWN,
  footprintCorners,
  localToWorld,
  townBuilding,
  type TownBuildingId,
} from '../../scenes/town/town-layout.ts';
import { dominantBiome, type Biome } from '../terrain/biomes.ts';
import { groundHeight } from '../terrain/ground.ts';
import { lampPosts, roadSigns } from '../terrain/furniture.ts';
import { createRandom, type Random } from '../terrain/random.ts';
import { TRAFFIC_SHOULDER_METERS } from '../traffic/corridors.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  TOWN_RADIUS_METERS,
  areaAt,
  bridgeOf,
  forwardOf,
  headingOf,
  nearChannel,
  placeOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
  roadOf,
  type Place,
  type Pose,
} from '../world-layout.ts';
import { DRESSING_BOXES, dressingOutline, type DressingModelId } from './dressing-models.ts';
import type { AccessZone } from './access.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import { roadJunctions } from './junctions.ts';
import { roadFencePanels } from './road-fences.ts';
import { insideConvex, roadsideLots, type RoadsideLot } from './roadside-lots.ts';
import { SETTLEMENTS, type SettlementStyle } from './settlements.ts';
import {
  armLabels,
  signpostPlans,
  signpostSpots,
  type SignArm,
  type SignpostPlan,
} from './signposts.ts';
import { worldAccessZones } from './world-access.ts';

/**
 * The dressing of the open world (presentation only, off chain): what makes Town, the
 * settlements, and the roadsides look lived in beyond the lots' houses and gardens. Each junction
 * gets its direction signposts on its corners (`signposts.ts`; nowhere else); Town's square gets a
 * market row beside the street vendor, planters and benches, and a small car park; each lot's yard gets clutter of its kind (a bench under the garden tree, a rock
 * garden, a paddock fence and a muddy yard on a farm, a tent and a campfire or a canoe by a forest
 * cabin); and the open roadsides get picnic spots, benches at the views, campsites and rock
 * outcrops in the woods, rubble on the rocky land, and farm stands near the farms. Only scenery
 * models are used (`DRESSING_MODELS`, `isWorldScenery`).
 *
 * Pure and deterministic: every client builds the same pieces from the seeds below. A piece never
 * stands on or within `DRESSING_ROAD_KEEP_METERS` of a road surface (the curb strip stays free
 * for people walking along the streets and for passing traffic; a junction's signpost stands on
 * the verge, `SIGNPOST_ROAD_KEEP_METERS`), nor in a channel, a lake area, the bridge's approaches,
 * a lot, a way in (`access.ts`: driveways, paths, Town's paths and parking, junction mouths),
 * Town's buildings, lamps, benches, pumps, people, or spawn, the homes of the animals, the road
 * furniture, or another piece; and only where the ground
 * under it is dry and nearly level. Each piece stands at the lowest ground under its outline. The
 * scatter keeps its trees and rocks off the pieces (`clearOfDressing`); the scene draws them
 * (`scenes/world/WorldDressing.tsx`) and collides with them (`scenes/world/dressing-solids.ts`).
 */

/** Where a piece of dressing stands: its kind of place. */
export type DressingZone = 'town' | 'yard' | 'roadside' | 'junction';

/** One model of the dressing: its base, the way its front (+Z) faces, and its scale. */
export interface DressingPiece {
  readonly model: DressingModelId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
  /** What it takes on the ground: the convex outline of its box, in the world. */
  readonly outline: readonly GroundSpot[];
  readonly zone: DressingZone;
}

/**
 * Pieces keep this far from the edge of every road surface: the curb strip where people walk
 * along the streets and where passing traffic swerves stays free.
 */
export const DRESSING_ROAD_KEEP_METERS = 3;
/** Room between a piece and anything else. */
export const DRESSING_GAP_METERS = 0.3;
/** The ground under a small piece may vary this much; it stands at the lowest point. */
export const DRESSING_SPREAD_METERS = 0.45;

// Vignettes: small groups of pieces placed together around an anchor.

/** One piece of a vignette, in the anchor's frame (+Z toward the anchor's front). */
export interface VignettePart {
  readonly model: DressingModelId;
  readonly x: number;
  readonly z: number;
  /** Turn from the anchor's heading, in radians. */
  readonly turn: number;
  readonly scale?: number;
}

/**
 * A vignette: its pieces, of which the leading `need` stand together or the vignette is not
 * placed; any other piece that cannot stand is left out.
 */
export interface Vignette {
  readonly need: number;
  readonly parts: readonly VignettePart[];
}

const vignette = (need: number, parts: readonly VignettePart[]): Vignette => ({ need, parts });

const part = (
  model: DressingModelId,
  x: number,
  z: number,
  turn = 0,
  scale?: number,
): VignettePart => (scale === undefined ? { model, x, z, turn } : { model, x, z, turn, scale });

/**
 * A run of `count` fence panels from (`x0`, `z0`) of the anchor's frame, along its X turned by
 * `turn`, the panels meeting end to end (their outlines are inset, `OUTLINE_INSET`).
 */
function fenceRun(x0: number, z0: number, count: number, turn = 0): VignettePart[] {
  const panel = DRESSING_BOXES.fence.maxX - DRESSING_BOXES.fence.minX;
  // The anchor's X turned by `turn`, as `localToWorld` turns a model's X.
  const dx = Math.cos(turn);
  const dz = -Math.sin(turn);
  return Array.from({ length: count }, (_, index) => {
    const along = panel * (index + 0.5);
    return part('fence', x0 + dx * along, z0 + dz * along, turn);
  });
}

const VIGNETTES = {
  /** Two benches facing a campfire ring, a boulder to sit on, and a bush. */
  picnic: vignette(2, [
    part('campfire', 0, 0),
    part('bench', 0, 2.1, Math.PI),
    part('bench', 2.2, -0.6, -Math.PI / 2 - 0.3),
    part('rock-small', -2.1, 0.5, 0.7, 0.5),
    part('bush', -1.6, -2.4, 1.1, 0.9),
  ]),
  /** Benches looking out over the land, away from the road, with a bush either side. */
  viewpoint: vignette(2, [
    part('bench', 0, 0, Math.PI),
    part('bench', 2.4, -0.3, Math.PI - 0.25),
    part('bush', -1.9, 0.2, 0.4, 0.85),
    part('bush', 4.3, -0.4, 2.2, 0.8),
  ]),
  /** A tent with its campfire, a bench, and stones. */
  campsite: vignette(2, [
    part('camping-tent', 0, -1.2, 0.3),
    part('campfire', 0.3, 1.8),
    part('bench', 2.4, 2.4, -Math.PI / 2 - 0.4),
    part('rock-small', -2, 2.6, 0.4, 0.45),
    part('rock-small', 2.5, -1.6, 2.1, 0.55),
  ]),
  /** A rock outcrop: two boulders with smaller stones and a bush in their lee. */
  outcrop: vignette(1, [
    part('rock-large', 0, 0, 0.2, 1.15),
    part('rock-small', 3, 1.2, 1.4, 0.75),
    part('rock-small', -2.6, 1.6, 2.6, 0.55),
    part('rock-large', -0.9, -3.6, 4.1, 0.8),
    part('bush', 3, -2.4, 0.9, 0.9),
  ]),
  /** Rubble on rocky land: stones of every size. */
  rubble: vignette(1, [
    part('rock-large', 0, 0, 1.2, 0.75),
    part('rock-small', 2.4, 0.7, 0.3, 0.6),
    part('rock-small', -2.2, 0.9, 2.2, 0.45),
    part('rock-small', 0.5, 2.4, 3.7, 0.38),
    part('rock-small', -1, -2.3, 5.1, 0.5),
  ]),
  /** A farm stand by the road: the stall, a bench, a muddy patch, a fence behind. */
  farmStand: vignette(1, [
    part('market-stall', 0, 0),
    part('bench', -3.6, 0.6, 0.2),
    part('mud-patch', 4.4, -2, 0.5),
    ...fenceRun(-3.4, -4.6, 4),
  ]),
  /** A paddock corner: an L of fence panels with a muddy patch inside. */
  paddock: vignette(3, [
    part('mud-patch', 2.9, -2.9, 0.3),
    ...fenceRun(0.5, 0, 4),
    ...fenceRun(0, -0.5, 3, Math.PI / 2),
  ]),
  /** A small pen behind a farmhouse: a muddy patch and a corner of fence. */
  pen: vignette(3, [
    part('mud-patch', 2.6, -2.4, 0.3, 0.85),
    ...fenceRun(0.5, 0, 3),
    ...fenceRun(0, -0.5, 2, Math.PI / 2),
  ]),
  /** The square's market row: three stalls in a gentle arc, a bench, and planters. */
  market: vignette(3, [
    part('market-stall', 0, 0),
    part('market-stall', 4.8, -0.5, -0.15),
    part('market-stall', -4.8, -0.5, 0.15),
    part('bench', 0, 3.1, Math.PI),
    part('bush', 7.6, -0.4, 1.3, 0.8),
    part('bush', -7.6, -0.4, 2.6, 0.8),
  ]),
  /** Two planters with a bench between them. */
  planters: vignette(3, [
    part('bench', 0, 0),
    part('bush', 1.7, 0, 0.6, 0.85),
    part('bush', -1.7, 0, 2.3, 0.85),
  ]),
  /** A small car park: three cars side by side with a bush at each end. */
  carPark: vignette(3, [
    part('ambient-car-1', 0, 0),
    part('ambient-car-3', 2.9, 0.3),
    part('ambient-car-2', -3.4, -0.1),
    part('bush', 5.4, 0.8, 0.5, 0.9),
    part('bush', -6.2, 0.8, 1.7, 0.9),
  ]),
  /** A garden bench with a bush. */
  gardenBench: vignette(1, [part('bench', 0, 0), part('bush', 1.6, -0.4, 1.4, 0.8)]),
  /** A rock garden: a boulder and two stones. */
  rockGarden: vignette(2, [
    part('rock-small', 0, 0, 0.8, 0.6),
    part('rock-small', 1.7, 0.5, 2.4, 0.42),
    part('rock-small', -1.5, 0.7, 4, 0.35),
  ]),
  /** Children camping in the garden: a tent and a bush. */
  gardenTent: vignette(1, [part('camping-tent', 0, 0, 0.4), part('bush', 1.8, -0.6, 0.2, 0.75)]),
  /** A forest cabin's yard: a canoe laid up on the grass and a stone. */
  laidUpCanoe: vignette(1, [
    part('canoe', 0, 0, Math.PI / 2 + 0.15),
    part('rock-small', 0, 1.6, 1, 0.4),
  ]),
  /** A forest cabin's fire ring with a bench. */
  fireRing: vignette(2, [part('campfire', 0, 0), part('bench', 0, 2, Math.PI)]),
  // The lake shores (`lake-dressing.ts`).
  /** Two canoes pulled up on the bank, side by side, with a stone. */
  canoeLanding: vignette(1, [
    part('canoe', 0, 0, Math.PI / 2 + 0.1),
    part('canoe', 0, -1.8, Math.PI / 2 - 0.08),
    part('rock-small', 3.4, 0.3, 0.5, 0.45),
  ]),
  /** The waterfall over its rocks, with boulders at its sides. */
  waterfallPool: vignette(1, [
    part('waterfall', 0, 0),
    part('rock-large', 4.6, -0.5, 0.6, 0.9),
    part('rock-small', -4.2, 0.3, 1.9, 0.7),
    part('bush', -3.8, -2.8, 0, 0.9),
  ]),
  /** The lighthouse with a bench by its keeper's porch and planting around. */
  lighthouseKeep: vignette(1, [
    part('lighthouse', 0, 0),
    part('bench', 5.2, 3.6, -Math.PI / 2),
    part('bush', -4.8, 4.2, 0.7),
    part('bush', 4.8, -2.2, 2.1),
    part('rock-small', -4.6, -2.6, 1.2, 0.6),
  ]),
  /** The quarry's rock crusher with its rail siding and broken rock around. */
  quarryWorks: vignette(2, [
    part('quarry-structures', 0, 0),
    part('rails', 0, -6.5, Math.PI / 2),
    part('rock-large', 9.4, 1, 0.4, 1),
    part('rock-small', 8.8, -3.4, 1.3, 0.7),
    part('rock-small', -9.2, 1.8, 2, 0.8),
    part('rock-large', -9.6, -2.8, 3, 0.85),
  ]),
} as const satisfies Readonly<Record<string, Vignette>>;

export type VignetteId = keyof typeof VIGNETTES;

/** A vignette by its id: its pieces and how many lead it. */
export function vignetteOf(id: VignetteId): Vignette {
  return VIGNETTES[id];
}

// Geometry.

interface Extent {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function extentOf(outline: readonly GroundSpot[]): Extent {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of outline) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  return { minX, maxX, minZ, maxZ };
}

/** A regular polygon around a point. */
function disc(x: number, z: number, radius: number, sides = 8): GroundSpot[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius };
  });
}

/** A rectangle along a heading, by its middle, width (across), and length (along). */
function strip(pose: Pose, width: number, length: number): GroundSpot[] {
  return [
    localToWorld(pose, -width / 2, -length / 2),
    localToWorld(pose, width / 2, -length / 2),
    localToWorld(pose, width / 2, length / 2),
    localToWorld(pose, -width / 2, length / 2),
  ];
}

/** Points over a convex outline: its corners, points along its edges, and its middle. */
function samplesOf(outline: readonly GroundSpot[], spacing: number): GroundSpot[] {
  const samples: GroundSpot[] = [];
  let sumX = 0;
  let sumZ = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    sumX += a.x;
    sumZ += a.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / spacing));
    for (let step = 0; step < steps; step += 1) {
      samples.push({
        x: a.x + ((b.x - a.x) * step) / steps,
        z: a.z + ((b.z - a.z) * step) / steps,
      });
    }
  }
  samples.push({ x: sumX / outline.length, z: sumZ / outline.length });
  return samples;
}

// What the dressing keeps clear of.

interface Obstacle {
  readonly outline: readonly GroundSpot[];
  readonly extent: Extent;
}

function obstacle(outline: readonly GroundSpot[]): Obstacle {
  return { outline, extent: extentOf(outline) };
}

/** Outlines by the cells of a grid they touch. */
class OutlineGrid {
  private readonly cells = new Map<string, Obstacle[]>();
  private static readonly CELL = 24;

  add(item: Obstacle): void {
    for (const key of OutlineGrid.keys(item.extent, 0)) {
      const list = this.cells.get(key);
      if (list === undefined) this.cells.set(key, [item]);
      else list.push(item);
    }
  }

  /** True when an outline keeps `gap` from every outline in the grid. */
  clear(outline: readonly GroundSpot[], gap: number): boolean {
    const extent = extentOf(outline);
    const seen = new Set<Obstacle>();
    for (const key of OutlineGrid.keys(extent, gap)) {
      for (const other of this.cells.get(key) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        if (
          extent.minX - gap > other.extent.maxX ||
          extent.maxX + gap < other.extent.minX ||
          extent.minZ - gap > other.extent.maxZ ||
          extent.maxZ + gap < other.extent.minZ
        ) {
          continue;
        }
        if (outlineGap(outline, other.outline) < gap) return false;
      }
    }
    return true;
  }

  private static keys(extent: Extent, reach: number): string[] {
    const cell = OutlineGrid.CELL;
    const keys: string[] = [];
    const minColumn = Math.floor((extent.minX - reach) / cell);
    const maxColumn = Math.floor((extent.maxX + reach) / cell);
    const minRow = Math.floor((extent.minZ - reach) / cell);
    const maxRow = Math.floor((extent.maxZ + reach) / cell);
    for (let column = minColumn; column <= maxColumn; column += 1) {
      for (let row = minRow; row <= maxRow; row += 1) keys.push(`${column}:${row}`);
    }
    return keys;
  }
}

/** The paths from the square to the fronts of the counters of Town (`town-models.ts`). */
const TOWN_PATHS: readonly TownBuildingId[] = ['scrap-shop', 'workshop-garage', 'museum'];
/** Room kept around Town's buildings, paths, people, and what stands on the square. */
const TOWN_MARGIN_METERS = 1.5;
/** Room kept around the bridge's span along the road and to each side. */
const BRIDGE_CLEAR_METERS = 25;

/** Everything of Town, the roads, the lots, and the animals that dressing keeps clear of. */
function fixedObstacles(): Obstacle[] {
  const town = placeOf(0);
  const items: Obstacle[] = [];
  for (const building of TOWN_BUILDINGS) {
    items.push(obstacle(footprintCorners(building, TOWN_MARGIN_METERS)));
  }
  for (const id of TOWN_PATHS) {
    const building = townBuilding(id);
    const front = localToWorld(building.pose, 0, building.depth / 2);
    const dx = front.x - town.x;
    const dz = front.z - town.z;
    const distance = Math.hypot(dx, dz);
    const middle = { x: town.x + dx / 2, z: town.z + dz / 2, heading: headingOf(dx, dz) };
    items.push(obstacle(strip(middle, 2.6 + TOWN_MARGIN_METERS * 2, distance)));
  }
  for (const pose of LAMP_POSES) items.push(obstacle(disc(pose.x, pose.z, 0.8)));
  for (const pose of BENCH_POSES) items.push(obstacle(disc(pose.x, pose.z, 1.4)));
  for (const pose of FUEL_PUMP_POSES) items.push(obstacle(disc(pose.x, pose.z, 1.2)));
  for (const pose of Object.values(TOWN_CHARACTER_POSES)) {
    items.push(obstacle(disc(pose.x, pose.z, 1.8)));
  }
  items.push(obstacle(disc(TOWN_PARKING.x, TOWN_PARKING.z, 4.5)));
  items.push(obstacle(disc(TOWN_SPAWN.x, TOWN_SPAWN.z, 2.5)));
  // The animals roam around their homes.
  for (const herd of HERDS) {
    const home = homeOf(herd);
    items.push(obstacle(disc(home.x, home.z, herd.radius + 2, 16)));
  }
  // The road furniture: lamps, fence panels, signs.
  for (const lamp of lampPosts()) items.push(obstacle(disc(lamp.x, lamp.z, 0.6)));
  for (const panel of roadFencePanels()) {
    const forward = forwardOf(panel.heading);
    const middle = {
      x: panel.x + (forward.x * panel.length) / 2,
      z: panel.z + (forward.z * panel.length) / 2,
      heading: panel.heading,
    };
    items.push(obstacle(strip(middle, 0.6, panel.length)));
  }
  for (const sign of roadSigns()) items.push(obstacle(disc(sign.pose.x, sign.pose.z, 1)));
  const bridge = bridgeOf(1);
  if (bridge !== undefined) {
    const start = pointAlong(1, bridge.start - BRIDGE_CLEAR_METERS);
    const end = pointAlong(1, bridge.end + BRIDGE_CLEAR_METERS);
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const middle = {
      x: (start.x + end.x) / 2,
      z: (start.z + end.z) / 2,
      heading: headingOf(end.x - start.x, end.z - start.z),
    };
    items.push(obstacle(strip(middle, BRIDGE_CLEAR_METERS * 2, length)));
  }
  // The lots' buildings and props, and the settlements' signs.
  for (const lot of roadsideLots()) {
    for (const piece of [lot.building, ...lot.props]) items.push(obstacle(piece.outline));
  }
  // The ways in: driveways, paths, Town's paths and parking, the junction mouths (`access.ts`).
  for (const zone of worldAccessZones()) items.push(obstacle(zone.outline));
  return items;
}

/** True where dressing may stand: dry land in Town or between the places, off the channels. */
function landAt(x: number, z: number): boolean {
  const area = areaAt(x, z);
  if (area !== undefined && area !== 0) return false;
  return !nearChannel(x, z, 4);
}

/**
 * The height a piece stands at on its outline: the lowest ground under it, or undefined when the
 * ground there is not level enough, is wet, lies too close to a road, or is not land.
 */
function footingOf(
  outline: readonly GroundSpot[],
  spread: number,
  roadKeep = DRESSING_ROAD_KEEP_METERS,
): number | undefined {
  let low = Infinity;
  let high = -Infinity;
  for (const sample of samplesOf(outline, roadKeep < 1 ? 0.25 : 1)) {
    if (!landAt(sample.x, sample.z)) return undefined;
    if (roadEdgeDistance(sample.x, sample.z) < roadKeep) return undefined;
    const ground = groundHeight(sample.x, sample.z);
    low = Math.min(low, ground);
    high = Math.max(high, ground);
  }
  if (low < -0.05 || high - low > spread) return undefined;
  return low;
}

/** The state of the generation: what stands already, and the lot yards outside the yard zone. */
class Placed {
  readonly grid = new OutlineGrid();
  readonly yards = new OutlineGrid();
  readonly pieces: DressingPiece[] = [];
  /** The ways in the dressing itself opens: the car park's way out to its street. */
  readonly ways: AccessZone[] = [];

  constructor() {
    for (const item of fixedObstacles()) this.grid.add(item);
    for (const lot of roadsideLots()) this.yards.add(obstacle(lot.yard));
  }

  /**
   * A piece if it may stand at a pose, apart from what stands and from `pending` outlines, or
   * undefined. Nothing is kept.
   */
  fit(
    model: DressingModelId,
    pose: Pose,
    scale: number,
    zone: DressingZone,
    within: readonly GroundSpot[] | undefined,
    pending: readonly (readonly GroundSpot[])[],
    roadKeep = DRESSING_ROAD_KEEP_METERS,
  ): DressingPiece | undefined {
    const outline = dressingOutline(model, pose, scale);
    if (within !== undefined && !outline.every((point) => insideConvex(within, point.x, point.z))) {
      return undefined;
    }
    if (!this.grid.clear(outline, DRESSING_GAP_METERS)) return undefined;
    // Outside a yard it dresses, the dressing never reaches into a lot.
    if (within === undefined && !this.yards.clear(outline, DRESSING_GAP_METERS)) return undefined;
    if (pending.some((other) => outlineGap(outline, other) < DRESSING_GAP_METERS)) return undefined;
    const kind = DRESSING_BOXES[model].kind;
    const y = footingOf(outline, kind === 'small' ? DRESSING_SPREAD_METERS : 0.6, roadKeep);
    if (y === undefined) return undefined;
    return { model, x: pose.x, y, z: pose.z, heading: pose.heading, scale, outline, zone };
  }

  keep(piece: DressingPiece): void {
    this.grid.add(obstacle(piece.outline));
    this.pieces.push(piece);
  }

  /**
   * Places a vignette around an anchor: its leading `need` pieces all stand or none does; every
   * other piece that can stand is kept. True when the leading pieces stood.
   */
  tryVignette(
    vignette: Vignette,
    anchor: Pose,
    zone: DressingZone,
    within?: readonly GroundSpot[],
  ): boolean {
    const poseOf = (item: VignettePart): Pose => ({
      ...localToWorld(anchor, item.x, item.z),
      heading: anchor.heading + item.turn,
    });
    const lead: DressingPiece[] = [];
    for (const item of vignette.parts.slice(0, vignette.need)) {
      const piece = this.fit(
        item.model,
        poseOf(item),
        item.scale ?? 1,
        zone,
        within,
        lead.map((other) => other.outline),
      );
      if (piece === undefined) return false;
      lead.push(piece);
    }
    for (const piece of lead) this.keep(piece);
    for (const item of vignette.parts.slice(vignette.need)) {
      const piece = this.fit(item.model, poseOf(item), item.scale ?? 1, zone, within, []);
      if (piece !== undefined) this.keep(piece);
    }
    return true;
  }
}

// The junctions.

/**
 * A junction's signpost keeps its whole outline, arms included, this far from the edge of every
 * road surface: past the traffic shoulder (`clearOfTraffic`), as near as a road sign stands.
 */
export const SIGNPOST_ROAD_KEEP_METERS = 0.6;

/** A direction signpost at a junction, and the names on its arms. */
export interface JunctionSignpost {
  readonly junction: string;
  readonly piece: DressingPiece;
  readonly labels: readonly { readonly arm: SignArm; readonly text: string }[];
  readonly plan: SignpostPlan;
}

/** The signposts of every junction, each on the first clear spot of its corner. */
function dressJunctions(placed: Placed): JunctionSignpost[] {
  const posts: JunctionSignpost[] = [];
  for (const junction of roadJunctions()) {
    for (const plan of signpostPlans(junction)) {
      for (const spot of signpostSpots(plan)) {
        const piece = placed.fit(
          'sign-direction',
          spot,
          1,
          'junction',
          undefined,
          [],
          SIGNPOST_ROAD_KEEP_METERS,
        );
        if (piece === undefined) continue;
        placed.keep(piece);
        posts.push({ junction: junction.id, piece, labels: armLabels(plan), plan });
        break;
      }
    }
  }
  return posts;
}

// Town.

/** The vignettes of Town's square, by the quarter they dress (toward the junction). */
const TOWN_QUARTERS: readonly {
  readonly angle: number;
  readonly vignettes: readonly VignetteId[];
}[] = [
  // North west, beside the street vendor's stall: the market row.
  { angle: -Math.PI * 0.75, vignettes: ['market', 'planters'] },
  // North east, by the merchant's shop.
  { angle: -Math.PI * 0.25, vignettes: ['planters', 'planters'] },
  // South east, by the workshop: the spawn and the parked vehicle keep their room.
  { angle: Math.PI * 0.25, vignettes: ['planters', 'gardenBench'] },
  // South west, by the museum and the notice board.
  { angle: Math.PI * 0.75, vignettes: ['planters', 'market', 'gardenBench'] },
];

/** Radii from the junction at which Town's square vignettes are tried. */
const TOWN_RADII: readonly number[] = [17, 21, 25, 29, 33, 38];
/** Turns off a quarter's middle at which they are tried. */
const TOWN_SWINGS: readonly number[] = [0, 0.16, -0.16, 0.3, -0.3];

function townAnchor(angle: number, radius: number): Pose {
  const town = placeOf(0);
  const x = town.x + Math.cos(angle) * radius;
  const z = town.z + Math.sin(angle) * radius;
  // Its front looks at the junction.
  return { x, z, heading: headingOf(town.x - x, town.z - z) };
}

function dressTown(placed: Placed): void {
  for (const quarter of TOWN_QUARTERS) {
    for (const id of quarter.vignettes) {
      search: for (const radius of TOWN_RADII) {
        for (const swing of TOWN_SWINGS) {
          if (
            placed.tryVignette(VIGNETTES[id], townAnchor(quarter.angle + swing, radius), 'town')
          ) {
            break search;
          }
        }
      }
    }
  }
  dressCarPark(placed);
}

/** The noses of the car park's cars stand this far from the road edge, in meters. */
const CAR_PARK_NOSE_METERS = DRESSING_ROAD_KEEP_METERS + 0.4;
/** From the noses back to the anchor of the car park vignette, in meters. */
const CAR_PARK_DEPTH_METERS = 2.7;
/** The way out of the car park across the verge: as wide as its row of cars, in meters. */
const CAR_PARK_WAY_WIDTH_METERS = 10;
/** Where along each road the car park is tried, in meters from the junction. */
const CAR_PARK_FROM_METERS = 20;
const CAR_PARK_TO_METERS = 400;
const CAR_PARK_STEP_METERS = 2;

/**
 * A small car park beside a street, its cars nosed toward the street, with the verge between
 * them and the road left open as their way out (`access.ts`): Town's streets first, then the
 * roads out of Town. Nothing placed after it stands in the way out, and the scatter keeps out.
 */
function dressCarPark(placed: Placed): void {
  for (
    let meters = CAR_PARK_FROM_METERS;
    meters <= CAR_PARK_TO_METERS;
    meters += CAR_PARK_STEP_METERS
  ) {
    for (const lakeId of LAKE_IDS) {
      for (const side of [1, -1] as const) {
        const nose = roadsideAnchor(lakeId, meters, side, CAR_PARK_NOSE_METERS);
        const reach = CAR_PARK_NOSE_METERS + TRAFFIC_SHOULDER_METERS;
        const way = strip(
          { ...localToWorld(nose, 0, reach / 2), heading: nose.heading },
          CAR_PARK_WAY_WIDTH_METERS,
          reach,
        );
        if (!placed.grid.clear(way, DRESSING_GAP_METERS)) continue;
        if (!placed.yards.clear(way, DRESSING_GAP_METERS)) continue;
        if (way.some((point) => !landAt(point.x, point.z))) continue;
        const anchor = {
          ...localToWorld(nose, 0, -CAR_PARK_DEPTH_METERS),
          heading: nose.heading,
        };
        const zone = TOWN_RADIUS_METERS > meters ? 'town' : 'roadside';
        const before = placed.pieces.length;
        if (!placed.tryVignette(VIGNETTES.carPark, anchor, zone)) continue;
        placed.grid.add(obstacle(way));
        const cars = placed.pieces
          .slice(before)
          .filter((piece) => piece.model.startsWith('ambient-car'))
          .map((piece) => piece.outline);
        placed.ways.push({ kind: 'parking', id: 'car-park', outline: way, serves: cars });
        return;
      }
    }
  }
}

// The lots' yards.

/** The yard vignettes of each style of settlement, by odds. */
const YARD_VIGNETTES: Readonly<
  Record<SettlementStyle, readonly (readonly [VignetteId | undefined, number])[]>
> = {
  town: [
    ['gardenBench', 2],
    ['rockGarden', 1],
    [undefined, 1],
  ],
  suburb: [
    ['gardenBench', 2],
    ['rockGarden', 1.5],
    ['gardenTent', 1],
    ['planters', 1],
  ],
  urban: [
    ['planters', 2],
    ['gardenBench', 1.5],
    [undefined, 1],
  ],
  farm: [
    ['pen', 2],
    ['rockGarden', 1],
    ['gardenBench', 1],
  ],
  forest: [
    ['fireRing', 1.5],
    ['laidUpCanoe', 1.2],
    ['rockGarden', 1],
    ['gardenTent', 0.8],
  ],
  fuelStop: [
    ['rockGarden', 1],
    ['planters', 1],
    [undefined, 1],
  ],
};

function pick<T>(choices: readonly (readonly [T, number])[], roll: number): T | undefined {
  const total = choices.reduce((sum, [, weight]) => sum + weight, 0);
  let at = roll * total;
  for (const [choice, weight] of choices) {
    at -= weight;
    if (at < 0) return choice;
  }
  return choices.at(-1)?.[0];
}

/** Places in a lot where yard clutter is tried, in the frame of its building (front +Z). */
function yardAnchors(lot: RoadsideLot): Pose[] {
  const building = lot.building;
  // The outline's corners run along the building's X, then its Z (`pieceOutline`).
  const width = Math.hypot(
    (building.outline[1]?.x ?? 0) - (building.outline[0]?.x ?? 0),
    (building.outline[1]?.z ?? 0) - (building.outline[0]?.z ?? 0),
  );
  const depth = Math.hypot(
    (building.outline[2]?.x ?? 0) - (building.outline[1]?.x ?? 0),
    (building.outline[2]?.z ?? 0) - (building.outline[1]?.z ?? 0),
  );
  const middle = {
    x: building.outline.reduce((sum, point) => sum + point.x, 0) / building.outline.length,
    z: building.outline.reduce((sum, point) => sum + point.z, 0) / building.outline.length,
    heading: building.heading,
  };
  // Behind the house, looking at its back; then beside it, looking at the road.
  const back = depth / 2 + 3.2;
  const side = width / 2 + 2.4;
  const at = (x: number, z: number, turn: number): Pose => ({
    ...localToWorld(middle, x, z),
    heading: building.heading + turn,
  });
  return [
    at(0, -back, 0),
    at(width * 0.3, -back, 0),
    at(-width * 0.3, -back, 0),
    at(side, -depth * 0.2, 0),
    at(-side, -depth * 0.2, 0),
    at(side, -back + 1, 0.4),
    at(-side, -back + 1, -0.4),
  ];
}

function dressYards(placed: Placed): void {
  const styles = new Map(SETTLEMENTS.map((settlement) => [settlement.id, settlement.style]));
  for (const lot of roadsideLots()) {
    const style = styles.get(lot.settlement);
    if (style === undefined) continue;
    const random = createRandom(hashString(lot.id));
    const count = random() < 0.35 ? 2 : 1;
    const anchors = yardAnchors(lot);
    let next = 0;
    for (let index = 0; index < count; index += 1) {
      const id = pick(YARD_VIGNETTES[style], random());
      if (id === undefined) continue;
      for (; next < anchors.length; next += 1) {
        const anchor = anchors[next];
        if (anchor === undefined) continue;
        if (placed.tryVignette(VIGNETTES[id], anchor, 'yard', lot.yard)) {
          next += 1;
          break;
        }
      }
    }
    // A farm keeps a pen on the open land beside its lot.
    if (style === 'farm') {
      for (const anchor of penAnchors(lot)) {
        if (placed.tryVignette(VIGNETTES.pen, anchor, 'yard')) break;
      }
    }
  }
}

/** Places beside a farm's lot, outside its yard, where its pen is tried (front +Z). */
function penAnchors(lot: RoadsideLot): Pose[] {
  const { building } = lot;
  const cos = Math.cos(building.heading);
  const sin = Math.sin(building.heading);
  // The yard in the building's frame: its X runs (cos, -sin), its Z (sin, cos).
  let minX = Infinity;
  let maxX = -Infinity;
  for (const corner of lot.yard) {
    const x = (corner.x - building.x) * cos - (corner.z - building.z) * sin;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  }
  // The pen reaches about 5 m along +X from its anchor.
  const at = (x: number, z: number): Pose => ({
    ...localToWorld(building, x, z),
    heading: building.heading,
  });
  return [at(maxX + 1, -2), at(minX - 6.5, -2), at(maxX + 1, -6), at(minX - 6.5, -6)];
}

/** A seed from a string (FNV-1a). */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

// The open roadsides.

/** Spacing of the roadside vignettes along a road, in meters, and how far it varies. */
const ROADSIDE_SPACING_METERS = 50;
const ROADSIDE_JITTER_METERS = 18;
/** Shifts along the road at which a roadside vignette is tried when its own spot fails. */
const ROADSIDE_SHIFTS: readonly number[] = [0, 9, -9, 18, -18];
/** A roadside vignette keeps this far from a settlement's stretch of road. */
const SETTLEMENT_CLEAR_METERS = 15;
/** Setbacks of a roadside vignette's anchor from the edge of the road surface. */
const ROADSIDE_SETBACKS: readonly number[] = [7, 9.5, 12, 15];
/** Farm stands stand this close to a farm settlement at most, along the road. */
const FARM_REACH_METERS = 260;

/** The vignettes of the open roadside by the biome of the land, by odds. */
const ROADSIDE_VIGNETTES: Readonly<Record<Biome, readonly (readonly [VignetteId, number])[]>> = {
  country: [
    ['picnic', 1.2],
    ['viewpoint', 1],
    ['outcrop', 0.8],
    ['paddock', 0.6],
  ],
  meadow: [
    ['picnic', 1.3],
    ['viewpoint', 1.1],
    ['paddock', 0.7],
    ['outcrop', 0.5],
  ],
  woods: [
    ['campsite', 1.3],
    ['outcrop', 1.2],
    ['picnic', 0.7],
    ['viewpoint', 0.4],
  ],
  urban: [
    ['viewpoint', 1.2],
    ['planters', 1],
    ['picnic', 0.6],
  ],
  rock: [
    ['rubble', 1.4],
    ['outcrop', 1.2],
    ['viewpoint', 0.6],
    ['picnic', 0.4],
  ],
};

/** The width of a road at a distance along it, between its points. */
function roadWidthAt(lakeId: LakeId, meters: number): number {
  const road = roadOf(lakeId);
  let previous = road[0];
  for (const point of road) {
    if (point.meters >= meters) {
      if (previous === undefined || point.meters === previous.meters) return point.width;
      const share = (meters - previous.meters) / (point.meters - previous.meters);
      return previous.width + (point.width - previous.width) * share;
    }
    previous = point;
  }
  return previous?.width ?? 0;
}

/** True when a stretch of road lies inside or near a settlement. */
function inSettlement(lakeId: LakeId, meters: number): boolean {
  return SETTLEMENTS.some(
    (settlement) =>
      settlement.lakeId === lakeId &&
      meters > settlement.from - SETTLEMENT_CLEAR_METERS &&
      meters < settlement.to + SETTLEMENT_CLEAR_METERS,
  );
}

function nearFarm(lakeId: LakeId, meters: number): boolean {
  return SETTLEMENTS.some(
    (settlement) =>
      settlement.lakeId === lakeId &&
      settlement.style === 'farm' &&
      meters > settlement.from - FARM_REACH_METERS &&
      meters < settlement.to + FARM_REACH_METERS,
  );
}

/** The anchor beside a road at `meters`, `setback` past its edge on `side`, facing the road. */
function roadsideAnchor(lakeId: LakeId, meters: number, side: 1 | -1, setback: number): Pose {
  const center = pointAlong(lakeId, meters);
  const forward = forwardOf(center.heading);
  const right = { x: -forward.z, z: forward.x };
  const reach = roadWidthAt(lakeId, meters) / 2 + setback;
  const x = center.x + right.x * side * reach;
  const z = center.z + right.z * side * reach;
  return { x, z, heading: headingOf(center.x - x, center.z - z) };
}

function dressRoadsides(placed: Placed): void {
  for (const lakeId of LAKE_IDS) {
    const random: Random = createRandom(0x0d7e55 + lakeId * 7919);
    const end = roadLength(lakeId) - LAKE_AREA_RADIUS_METERS - 10;
    let meters = TOWN_RADIUS_METERS + 15 + random() * ROADSIDE_JITTER_METERS;
    while (meters < end) {
      // Every stop draws the same numbers, placed or not, so one never shifts another.
      const sideRoll = random();
      const roll = random();
      const flip = random();
      const here = meters;
      meters += ROADSIDE_SPACING_METERS + (random() - 0.5) * 2 * ROADSIDE_JITTER_METERS;
      if (inSettlement(lakeId, here)) continue;
      const side: 1 | -1 = sideRoll < 0.5 ? 1 : -1;
      const center = pointAlong(lakeId, here);
      const biome = dominantBiome(center.x, center.z);
      const id: VignetteId | undefined =
        nearFarm(lakeId, here) && roll < 0.45 ? 'farmStand' : pick(ROADSIDE_VIGNETTES[biome], roll);
      if (id === undefined) continue;
      const orders: readonly (1 | -1)[] = side === 1 ? [1, -1] : [-1, 1];
      search: for (const shift of ROADSIDE_SHIFTS) {
        if (inSettlement(lakeId, here + shift)) continue;
        for (const order of orders) {
          for (const setback of ROADSIDE_SETBACKS) {
            const anchor = roadsideAnchor(lakeId, here + shift, order, setback);
            // A farm stand faces the road; the others half the time turn their back on it.
            const turned =
              id === 'farmStand' || flip < 0.5
                ? anchor
                : { ...anchor, heading: anchor.heading + Math.PI };
            if (placed.tryVignette(VIGNETTES[id], turned, 'roadside')) break search;
          }
        }
      }
    }
  }
}

// The whole dressing.

interface Dressed {
  readonly pieces: readonly DressingPiece[];
  readonly signposts: readonly JunctionSignpost[];
  readonly ways: readonly AccessZone[];
}

function dressAll(): Dressed {
  const placed = new Placed();
  const signposts = dressJunctions(placed);
  dressTown(placed);
  dressYards(placed);
  dressRoadsides(placed);
  return { pieces: placed.pieces, signposts, ways: placed.ways };
}

/**
 * Builds the dressing of the region afresh: the junctions' signposts, Town, then the yards, then
 * the roadsides.
 */
export function buildWorldDressing(): readonly DressingPiece[] {
  return dressAll().pieces;
}

let built: Dressed | undefined;

/** Every piece of the dressing of the region, built once: Town, the yards, and the roadsides. */
export function worldDressing(): readonly DressingPiece[] {
  built ??= dressAll();
  return built.pieces;
}

/** The ways in the dressing opens itself (`access.ts`): the car park's way out to its street. */
export function dressingAccessZones(): readonly AccessZone[] {
  built ??= dressAll();
  return built.ways;
}

/** The direction signposts at the junctions, with the names on their arms (part of the dressing). */
export function junctionSignposts(): readonly JunctionSignpost[] {
  built ??= dressAll();
  return built.signposts;
}

// The scatter's clearance.

/** Scattered props keep this much room from a piece of the dressing. */
const SCATTER_MARGIN_METERS = 1;

let clearGrid: OutlineGrid | undefined;

/**
 * True when a body of `radius` at a point keeps clear of every piece of the dressing: the scatter
 * grows no tree or rock there.
 */
export function clearOfDressing(x: number, z: number, radius: number): boolean {
  if (clearGrid === undefined) {
    const grid = new OutlineGrid();
    for (const piece of worldDressing()) grid.add(obstacle(piece.outline));
    for (const way of dressingAccessZones()) grid.add(obstacle(way.outline));
    clearGrid = grid;
  }
  return clearGrid.clear(disc(x, z, radius), SCATTER_MARGIN_METERS);
}

/** Every place the dressing is meant to stand on: dry land of Town or between the places. */
export function dressingLand(x: number, z: number): boolean {
  return landAt(x, z);
}

/** The world point of the middle of an outline. */
export function outlineMiddle(outline: readonly GroundSpot[]): Place {
  const sum = outline.reduce((total, point) => ({ x: total.x + point.x, z: total.z + point.z }), {
    x: 0,
    z: 0,
  });
  return { x: sum.x / outline.length, z: sum.z / outline.length };
}
