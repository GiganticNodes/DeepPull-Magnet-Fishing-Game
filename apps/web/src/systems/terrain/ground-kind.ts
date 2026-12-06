import { LAKE_IDS } from '@deeppull/game-data';

import { squareParts } from '../../scenes/town/town-models.ts';
import { townBuilding } from '../../scenes/town/town-layout.ts';
import { roadsideLots, type LotPaving } from '../placement/roadside-lots.ts';
import { areaRadius, bridgeOf, placeOf, roadOf } from '../world-layout.ts';
import { ROAD_SHOULDERS, surfaceOfWidth } from './road-mesh.ts';

/**
 * What the ground is made of at a point of the region, read from the drawn ground itself (pure):
 * the road ribbons with their shoulders and verges (`road-mesh.ts`), Town's square and its paths
 * (`squareParts`), the fuel station's slab, and the roadside lots' paving (`roadsideLots`), each
 * where it is drawn; everything else is the region's ground, grass between the places and in
 * Town, the lake areas' own ground there. Where two layers overlap the upper one counts, in the
 * order of `ground-layers.ts` (road over paving over ways over the ground).
 *
 * Built once on the first query into a grid of small cells keyed by number; a query looks at the
 * few shapes of its cell and allocates nothing, so the physics step can ask under every wheel.
 */

export type GroundKind =
  /** An asphalt road's carriageway. */
  | 'asphalt'
  /** An asphalt road's gravel shoulder. */
  | 'shoulder'
  /** A narrow track's dirt and ruts. */
  | 'track'
  /** A narrow track's grass verge. */
  | 'verge'
  /** The planks of the weight limited bridge. */
  | 'deck'
  /** Town's square, the fuel station's slab, a lot's forecourt. */
  | 'paving'
  /** Town's paths and the lots' footpaths. */
  | 'path'
  /** A lot's concrete driveway. */
  | 'driveway'
  /** A farm's packed earth yard and driveway. */
  | 'earth'
  /** A lake area's own ground, off its roads. */
  | 'lake'
  /** Grass: the fields and hills between the places, Town's lawns. */
  | 'field';

/** How high each kind lies in the stack of ground layers: the highest one at a point counts. */
const LAYER: Readonly<Record<GroundKind, number>> = {
  asphalt: 5,
  track: 5,
  deck: 5,
  shoulder: 4,
  verge: 4,
  paving: 3,
  path: 2,
  driveway: 2,
  earth: 2,
  lake: 1,
  field: 0,
};

/** Side of a grid cell, meters. */
const CELL_METERS = 8;
/** Offsets the cell indices so that every key is a positive whole number. */
const CELL_OFFSET = 1 << 15;

interface RoadShape {
  readonly type: 'road';
  readonly ax: number;
  readonly az: number;
  readonly dx: number;
  readonly dz: number;
  readonly lengthSquared: number;
  readonly halfA: number;
  readonly halfB: number;
  readonly metersA: number;
  readonly metersB: number;
  /** The bridge span of the road, in meters from the junction; empty when it has none. */
  readonly spanStart: number;
  readonly spanEnd: number;
}

/** A rectangle lying on the ground: its middle, its half sizes across and along, its heading. */
interface RectShape {
  readonly type: 'rect';
  readonly kind: GroundKind;
  readonly x: number;
  readonly z: number;
  readonly sin: number;
  readonly cos: number;
  readonly halfAcross: number;
  readonly halfAlong: number;
}

interface DiscShape {
  readonly type: 'disc';
  readonly kind: GroundKind;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

type Shape = RoadShape | RectShape | DiscShape;

let grid: Map<number, Shape[]> | undefined;

/** The lake areas as circles (x, z, radius), flat, so a query needs no lookup object. */
const LAKE_AREAS: readonly number[] = LAKE_IDS.flatMap((lakeId) => {
  const center = placeOf(lakeId);
  return [center.x, center.z, areaRadius(lakeId)];
});

/** True inside a lake's area (`areaAt` of `world-layout.ts`, without allocating). */
function inLakeArea(x: number, z: number): boolean {
  for (let index = 0; index + 2 < LAKE_AREAS.length; index += 3) {
    const dx = x - (LAKE_AREAS[index] ?? 0);
    const dz = z - (LAKE_AREAS[index + 1] ?? 0);
    const radius = LAKE_AREAS[index + 2] ?? 0;
    if (dx * dx + dz * dz <= radius * radius) return true;
  }
  return false;
}

function cellKey(column: number, row: number): number {
  return (column + CELL_OFFSET) * (2 * CELL_OFFSET) + (row + CELL_OFFSET);
}

function addShape(
  cells: Map<number, Shape[]>,
  shape: Shape,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): void {
  for (
    let column = Math.floor(minX / CELL_METERS);
    column <= Math.floor(maxX / CELL_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor(minZ / CELL_METERS);
      row <= Math.floor(maxZ / CELL_METERS);
      row += 1
    ) {
      const key = cellKey(column, row);
      const list = cells.get(key);
      if (list === undefined) cells.set(key, [shape]);
      else list.push(shape);
    }
  }
}

function addRect(
  cells: Map<number, Shape[]>,
  kind: GroundKind,
  x: number,
  z: number,
  heading: number,
  across: number,
  along: number,
): void {
  const shape: RectShape = {
    type: 'rect',
    kind,
    x,
    z,
    sin: Math.sin(heading),
    cos: Math.cos(heading),
    halfAcross: across / 2,
    halfAlong: along / 2,
  };
  const reach = Math.hypot(across, along) / 2;
  addShape(cells, shape, x - reach, x + reach, z - reach, z + reach);
}

/** The kind of a lot's paving strip as a vehicle feels it. */
const LOT_KINDS: Readonly<Record<LotPaving['kind'], GroundKind>> = {
  forecourt: 'paving',
  driveway: 'driveway',
  path: 'path',
  farmyard: 'earth',
};

function buildGrid(): Map<number, Shape[]> {
  const cells = new Map<number, Shape[]>();
  // The road ribbons, with the widest strip outside them (the asphalt's shoulder).
  const reachOut = Math.max(ROAD_SHOULDERS.asphalt, ROAD_SHOULDERS.track, ROAD_SHOULDERS.deck);
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    const span = bridgeOf(lakeId);
    for (let index = 0; index < road.length - 1; index += 1) {
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const shape: RoadShape = {
        type: 'road',
        ax: a.x,
        az: a.z,
        dx,
        dz,
        lengthSquared: dx * dx + dz * dz,
        halfA: a.width / 2,
        halfB: b.width / 2,
        metersA: a.meters,
        metersB: b.meters,
        spanStart: span?.start ?? Infinity,
        spanEnd: span?.end ?? -Infinity,
      };
      const reach = Math.max(a.width, b.width) / 2 + reachOut;
      addShape(
        cells,
        shape,
        Math.min(a.x, b.x) - reach,
        Math.max(a.x, b.x) + reach,
        Math.min(a.z, b.z) - reach,
        Math.max(a.z, b.z) + reach,
      );
    }
  }
  // Town's square and its paths, as drawn.
  for (const part of squareParts()) {
    const [x, , z] = part.at;
    if (part.shape === 'cylinder') {
      const radius = part.size[0] / 2;
      const shape: DiscShape = { type: 'disc', kind: 'paving', x, z, radius };
      addShape(cells, shape, x - radius, x + radius, z - radius, z + radius);
    } else {
      addRect(cells, 'path', x, z, part.turn ?? 0, part.size[0], part.size[2]);
    }
  }
  // The fuel station stands on its slab: the forecourt under the canopy and the pumps.
  const station = townBuilding('fuel-station');
  addRect(
    cells,
    'paving',
    station.pose.x,
    station.pose.z,
    station.pose.heading,
    station.width,
    station.depth,
  );
  // The roadside lots' forecourts, driveways, footpaths, and farmyards.
  for (const lot of roadsideLots()) {
    for (const strip of lot.paving) {
      addRect(
        cells,
        LOT_KINDS[strip.kind],
        strip.x,
        strip.z,
        strip.heading,
        strip.width,
        strip.length,
      );
    }
  }
  return cells;
}

function shapesAt(x: number, z: number): readonly Shape[] | undefined {
  grid ??= buildGrid();
  return grid.get(cellKey(Math.floor(x / CELL_METERS), Math.floor(z / CELL_METERS)));
}

/** The road kind at a point of a road shape, or undefined off its ribbon and shoulders. */
function roadKindAt(shape: RoadShape, x: number, z: number): GroundKind | undefined {
  const share =
    shape.lengthSquared === 0
      ? 0
      : Math.min(
          1,
          Math.max(
            0,
            ((x - shape.ax) * shape.dx + (z - shape.az) * shape.dz) / shape.lengthSquared,
          ),
        );
  const distance = Math.hypot(x - (shape.ax + shape.dx * share), z - (shape.az + shape.dz * share));
  const half = shape.halfA + (shape.halfB - shape.halfA) * share;
  const meters = shape.metersA + (shape.metersB - shape.metersA) * share;
  const deck = meters >= shape.spanStart && meters <= shape.spanEnd;
  const surface = deck ? 'deck' : surfaceOfWidth(half * 2);
  const edge = distance - half;
  if (edge <= 0) return surface;
  if (edge > ROAD_SHOULDERS[surface]) return undefined;
  return surface === 'asphalt' ? 'shoulder' : surface === 'track' ? 'verge' : 'deck';
}

function insideRect(shape: RectShape, x: number, z: number): boolean {
  const rx = x - shape.x;
  const rz = z - shape.z;
  // Along the heading (`forwardOf`: sin, cos) and across it.
  const along = rx * shape.sin + rz * shape.cos;
  const across = rx * shape.cos - rz * shape.sin;
  return Math.abs(along) <= shape.halfAlong && Math.abs(across) <= shape.halfAcross;
}

/** The kind of ground at a point of the region (see the module comment). */
export function groundKindAt(x: number, z: number): GroundKind {
  let best: GroundKind | undefined;
  let layer = -1;
  const shapes = shapesAt(x, z);
  if (shapes !== undefined) {
    for (const shape of shapes) {
      let kind: GroundKind | undefined;
      if (shape.type === 'road') kind = roadKindAt(shape, x, z);
      else if (shape.type === 'rect') kind = insideRect(shape, x, z) ? shape.kind : undefined;
      else if (Math.hypot(x - shape.x, z - shape.z) <= shape.radius) kind = shape.kind;
      if (kind !== undefined && LAYER[kind] > layer) {
        best = kind;
        layer = LAYER[kind];
      }
    }
  }
  if (best !== undefined) return best;
  return inLakeArea(x, z) ? 'lake' : 'field';
}
