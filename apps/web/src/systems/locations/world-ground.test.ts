import { readFileSync } from 'node:fs';
import path from 'node:path';

import { STRUCTURE_ASSETS } from '@deeppull/game-data';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { Vec3, type Mat4 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  identity,
  localMatrix,
  multiply,
  parseGlb,
  type Matrix,
} from '../../assets/glb-geometry.ts';
import {
  BRIDGE_CREEK,
  LOCATION_SLUGS,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import {
  loadRapier,
  type Rapier,
  type RapierCollider,
  type RapierWorld,
} from '../../engine/physics/rapier.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import { colliderLevelIndex, placementMatrix } from '../../scenes/lake/location-build.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import {
  isTerrainCollider,
  noteTerrainCollider,
  walkFilter,
} from '../collision/terrain-colliders.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import { vehicleLeavesTerrain } from '../driving/vehicle-ground.ts';
import { groundUnder } from '../player/walk-ground.ts';
import { walkGroundAt } from '../player/walk-location.ts';
import { CHUNK_CELLS, CHUNK_METERS } from '../terrain/chunks.ts';
import { buildChunkHeights } from '../terrain/terrain-chunk.ts';
import { channelCorridors, type Place } from '../world-layout.ts';
import { buildChannelGround } from './channel-mesh.ts';
import { CHANNEL_APRON_METERS, buildChannelCollider, channelStrips } from './channel-collider.ts';
import { channelWaters } from './channel-water.ts';
import {
  frameOf,
  frameToWorld,
  locationDisc,
  parseLocation,
  worldToFrame,
  type LocationData,
  type LocationFrame,
} from './location-data.ts';
import { channelGround } from './water-surface.ts';

/**
 * Solid ground everywhere around every location and along both channels (bug 109). The world is
 * built from the shipped models the way the game builds it (the location's ground and
 * structures at their collider levels, the terrain's heightfield chunks, the channels' colliders)
 * and probed on a grid with the walk's and the vehicles' own rules for which colliders count.
 * Every probe must meet ground, and the ground it meets must be the surface that is drawn there:
 * the channel's cross section over a channel, the terrain elsewhere. Before, the City River's
 * banks and the creek had no collider at all, and the walk and the vehicles leave the
 * heightfield out over a channel: a vehicle fell through the world there and was sent back to
 * where it was parked.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
/** The grid of the probes, in meters. */
const GRID_METERS = 4;
/** How far past a location's disc the probes reach, and along a channel past its end. */
const AROUND_METERS = 140;
/**
 * The collider is the drawn strip; where the apron overlaps the strip's edge (on the terrain's
 * flat shoulder) the two lie within a couple of centimeters.
 */
const DRAWN_TOLERANCE = 0.03;
/** The terrain's heightfield against the apron cut from the same cells. */
const TERRAIN_TOLERANCE = 0.02;
/** The longest and the shortest vehicle reach this far from their middle. */
const REACHES = [
  Math.max(...Object.values(VEHICLE_SPECS).map((spec) => spec.length)) / 2,
  Math.min(...Object.values(VEHICLE_SPECS).map((spec) => spec.length)) / 2,
];

interface LevelMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** Every level of a shipped GLB (nodes named `<name>_LOD<n>`), finest first (as `shore-exits`). */
async function levelsOf(url: string): Promise<LevelMesh[]> {
  await MeshoptDecoder.ready;
  const reader = parseGlb(readFileSync(path.join(PUBLIC, url.replace(/^\//, ''))));
  const nodes = reader.json.nodes ?? [];
  const found: { matrix: Matrix; mesh: number; level: number }[] = [];
  const visit = (index: number, parent: Matrix, level: number | undefined) => {
    const node = nodes[index];
    if (node === undefined) return;
    const matrix = multiply(parent, localMatrix(node));
    const match = /_LOD(\d+)$/.exec(node.name ?? '');
    const own = match?.[1] === undefined ? level : Number(match[1]);
    if (node.mesh !== undefined) found.push({ matrix, mesh: node.mesh, level: own ?? 0 });
    for (const child of node.children ?? []) visit(child, matrix, own);
  };
  const scene = reader.json.scenes?.[reader.json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, identity(), undefined);
  const levels = [...new Set(found.map((entry) => entry.level))].sort((a, b) => a - b);
  return levels.map((level) => {
    const positions: number[] = [];
    const indices: number[] = [];
    for (const { matrix, mesh, level: own } of found) {
      if (own !== level) continue;
      for (const primitive of reader.json.meshes?.[mesh]?.primitives ?? []) {
        const at = primitive.attributes.POSITION;
        if (at === undefined) continue;
        const position = reader.accessor(at);
        const base = positions.length / 3;
        const count = position.data.length / position.components;
        for (let vertex = 0; vertex < count; vertex += 1) {
          const x = position.data[vertex * position.components] ?? 0;
          const y = position.data[vertex * position.components + 1] ?? 0;
          const z = position.data[vertex * position.components + 2] ?? 0;
          for (let axis = 0; axis < 3; axis += 1) {
            positions.push(
              (matrix[axis] ?? 0) * x +
                (matrix[4 + axis] ?? 0) * y +
                (matrix[8 + axis] ?? 0) * z +
                (matrix[12 + axis] ?? 0),
            );
          }
        }
        const indexAccessor = (primitive as { readonly indices?: number }).indices;
        if (indexAccessor === undefined) {
          for (let vertex = 0; vertex < count; vertex += 1) indices.push(base + vertex);
        } else {
          for (const corner of reader.accessor(indexAccessor).data) indices.push(base + corner);
        }
      }
    }
    return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
  });
}

/** A level placed by a matrix, as the vertices of a trimesh collider. */
function placed(level: LevelMesh, matrix: Mat4): Float32Array {
  const out = new Float32Array(level.positions.length);
  const point = new Vec3();
  for (let at = 0; at + 2 < level.positions.length; at += 3) {
    point.set(level.positions[at] ?? 0, level.positions[at + 1] ?? 0, level.positions[at + 2] ?? 0);
    matrix.transformPoint(point, point);
    out[at] = point.x;
    out[at + 1] = point.y;
    out[at + 2] = point.z;
  }
  return out;
}

function layout(slug: LocationSlug): LocationData {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

type Loaded = Partial<Record<LocationSlug, MountedLocation>>;

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly loaded: Loaded;
  /** The channels' strips as they are drawn, for comparison only: no probe of a rule meets them. */
  readonly drawn: ReadonlySet<number>;
}

/** The terrain chunks over a rectangle of the world, noted as terrain like the streamer does. */
function addTerrain(
  R: Rapier,
  world: RapierWorld,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): void {
  const half = CHUNK_METERS / 2;
  for (
    let column = Math.floor(minX / CHUNK_METERS);
    column <= Math.floor(maxX / CHUNK_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor(minZ / CHUNK_METERS);
      row <= Math.floor(maxZ / CHUNK_METERS);
      row += 1
    ) {
      const terrain = world.createCollider(
        R.ColliderDesc.heightfield(CHUNK_CELLS, CHUNK_CELLS, buildChunkHeights(column, row), {
          x: CHUNK_METERS,
          y: 1,
          z: CHUNK_METERS,
        }).setTranslation(column * CHUNK_METERS + half, 0, row * CHUNK_METERS + half),
      );
      noteTerrainCollider(world, terrain);
    }
  }
}

/**
 * The world around a location as the game builds it: its ground and structures, the terrain,
 * and the channels drawn while it is in the scene (the creek always).
 */
async function scene(slug: LocationSlug | undefined): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const loaded: Loaded = {};
  if (slug !== undefined) {
    const data = layout(slug);
    const frame = frameOf(data);
    const handles = new Set<number>();
    const groundLevels = await levelsOf(data.groundModel);
    const ground = groundLevels[colliderLevelIndex(groundLevels.length, 'ground')];
    if (ground !== undefined) {
      const matrix = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1);
      const collider = R.ColliderDesc.trimesh(placed(ground, matrix), ground.indices);
      handles.add(world.createCollider(collider).handle);
    }
    for (const placement of data.placements) {
      if (!STRUCTURE_ASSETS.has(placement.asset)) continue;
      const levels = await levelsOf(placement.model);
      const level = levels[colliderLevelIndex(levels.length, 'structure')];
      if (level === undefined) continue;
      const matrix = placementMatrix(frame, placement);
      const collider = R.ColliderDesc.trimesh(placed(level, matrix), level.indices);
      handles.add(world.createCollider(collider).handle);
    }
    loaded[slug] = { data, frame, stance: undefined, approach: undefined, colliders: handles };
  }
  const drawn = new Set<number>();
  for (const channel of channelWaters(loaded)) {
    const mesh = buildChannelCollider(channel);
    world.createCollider(R.ColliderDesc.trimesh(mesh.vertices, mesh.indices));
    for (const strip of channelStrips(channel)) {
      const { positions } = buildChannelGround(strip);
      const indices = Uint32Array.from({ length: positions.length / 3 }, (_, index) => index);
      drawn.add(world.createCollider(R.ColliderDesc.trimesh(positions, indices)).handle);
    }
  }
  return { R, world, loaded, drawn };
}

/** The grid points of a rectangle in a frame, in the world. */
function gridOf(
  frame: LocationFrame,
  across: readonly [number, number],
  toward: readonly [number, number],
): Place[] {
  const points: Place[] = [];
  for (let a = across[0]; a <= across[1]; a += GRID_METERS) {
    for (let t = toward[0]; t <= toward[1]; t += GRID_METERS)
      points.push(frameToWorld(frame, a, t));
  }
  return points;
}

/** What a probe found wrong at a point. */
interface Fault {
  readonly x: number;
  readonly z: number;
  readonly who: string;
  readonly found: number | undefined;
  readonly drawn: number | undefined;
}

/**
 * The surface drawn at a point where a height can be compared: the channel's cross section over
 * a channel, the terrain elsewhere; undefined inside a location's disc (its own ground model).
 */
function drawnAt(built: Scene, point: Place): { height: number; tolerance: number } | undefined {
  const { world, loaded } = built;
  for (const location of Object.values(loaded)) {
    const disc = locationDisc(location.frame);
    if (Math.hypot(point.x - disc.x, point.z - disc.z) < disc.radius + 0.5) return undefined;
  }
  if (channelGround(loaded, point.x, point.z) !== undefined) {
    // The channel's strip as `Channels.tsx` draws it (its rows are straight between the
    // points of the cross section, also where the taper eases).
    const strip = probe(built, point, (collider) => built.drawn.has(collider.handle));
    return strip === undefined ? undefined : { height: strip, tolerance: DRAWN_TOLERANCE };
  }
  // The terrain is drawn from the heights of its heightfield, cell for cell.
  const terrain = probe(built, point, (collider) => isTerrainCollider(world, collider));
  return terrain === undefined ? undefined : { height: terrain, tolerance: TERRAIN_TOLERANCE };
}

/** The ground a ray straight down meets at a point, with the colliders `keep` lets count. */
function probe(
  { R, world }: Scene,
  point: Place,
  keep: (collider: RapierCollider) => boolean,
): number | undefined {
  return groundUnder(R, world, point.x, point.z, 60, 120, keep);
}

/** Every grid point where a vehicle or the walk finds no ground, or ground that is not drawn. */
function faults(built: Scene, points: readonly Place[]): Fault[] {
  const { world, loaded } = built;
  const found: Fault[] = [];
  const check = (point: Place, who: string, height: number | undefined) => {
    const drawn = drawnAt(built, point);
    const wrong =
      height === undefined ||
      (drawn !== undefined && Math.abs(height - drawn.height) > drawn.tolerance);
    if (wrong) found.push({ x: point.x, z: point.z, who, found: height, drawn: drawn?.height });
  };
  const walk = walkFilter(world);
  for (const point of points) {
    // The walk, with the filter `PlayerRig` gives it at this point.
    const ground = walkGroundAt(loaded, point);
    walk.state.location = ground.location;
    walk.state.channel = ground.channel;
    const onLocation = (collider: RapierCollider) =>
      !built.drawn.has(collider.handle) &&
      (ground.location === undefined || ground.location.colliders.has(collider.handle));
    check(
      point,
      'walk',
      probe(built, point, (c) => walk.keep(c) && onLocation(c)),
    );
    // A vehicle centered here, at its middle and at its four ends.
    for (const reach of REACHES) {
      const off = vehicleLeavesTerrain(loaded, point, reach);
      const keep = (collider: RapierCollider) =>
        !built.drawn.has(collider.handle) && !(off && isTerrainCollider(world, collider));
      for (const [dx, dz] of [
        [0, 0],
        [reach, 0],
        [-reach, 0],
        [0, reach],
        [0, -reach],
      ] as const) {
        const wheel = { x: point.x + dx, z: point.z + dz };
        check(wheel, `vehicle ${reach.toFixed(2)}`, probe(built, wheel, keep));
      }
    }
  }
  return found;
}

function summary(list: readonly Fault[]): string[] {
  return list
    .slice(0, 6)
    .map(
      (fault) =>
        `${fault.who} at (${fault.x.toFixed(1)}, ${fault.z.toFixed(1)}): found ${fault.found?.toFixed(2) ?? 'nothing'}, drawn ${fault.drawn?.toFixed(2) ?? '-'}`,
    );
}

/** Each probe builds a Rapier world and casts thousands of rays: slow on a busy machine. */
const PROBE_TIMEOUT_MS = 60_000;

const SLUGS = LOCATION_SLUGS.filter((slug) => locationAvailable(slug));

describe.each(SLUGS)('the ground around %s', (slug) => {
  it(
    'holds the walk and every vehicle everywhere, at the height that is drawn',
    async () => {
      const built = await scene(slug);
      const location = built.loaded[slug];
      expect(location).toBeDefined();
      if (location === undefined) return;
      const { frame } = location;
      const reach = locationDisc(frame).radius + AROUND_METERS;
      const disc = locationDisc(frame);
      // The grid is square in the location's frame: its corners reach `reach` times the root of 2.
      const cover = reach * Math.SQRT2 + 20;
      addTerrain(
        built.R,
        built.world,
        disc.x - cover,
        disc.x + cover,
        disc.z - cover,
        disc.z + cover,
      );
      built.world.step();
      const points = gridOf(frame, [-reach, reach], [-reach, reach]);
      expect(summary(faults(built, points))).toEqual([]);
      built.world.free();
    },
    PROBE_TIMEOUT_MS,
  );
});

describe.each(channelCorridors().map((corridor) => [corridor.id, corridor] as const))(
  'the ground along the %s channel',
  (id, corridor) => {
    it(
      'holds the walk and every vehicle from bank to bank and past both ends',
      async () => {
        // The river is drawn only while its location is in the scene; the creek always, with its
        // placeholder bed until Bridge Creek is there too.
        const states: (LocationSlug | undefined)[] =
          id === 'river' ? ['city-river'] : [undefined, BRIDGE_CREEK];
        for (const slug of states) {
          const built = await scene(slug);
          const frame: LocationFrame = { origin: corridor.origin, heading: corridor.heading };
          const along = corridor.halfLength + CHANNEL_APRON_METERS + 20;
          const wide: [number, number] = [corridor.toward[0] - 40, corridor.toward[1] + 40];
          const corners = [
            frameToWorld(frame, -along - 10, wide[0] - 10),
            frameToWorld(frame, along + 10, wide[0] - 10),
            frameToWorld(frame, -along - 10, wide[1] + 10),
            frameToWorld(frame, along + 10, wide[1] + 10),
          ];
          addTerrain(
            built.R,
            built.world,
            Math.min(...corners.map((corner) => corner.x)),
            Math.max(...corners.map((corner) => corner.x)),
            Math.min(...corners.map((corner) => corner.z)),
            Math.max(...corners.map((corner) => corner.z)),
          );
          built.world.step();
          const points = gridOf(frame, [-along, along], wide).filter((point) => {
            const { toward } = worldToFrame(frame, point.x, point.z);
            return toward >= wide[0] && toward <= wide[1];
          });
          expect(summary(faults(built, points)), `${id} with ${slug ?? 'no location'}`).toEqual([]);
          built.world.free();
        }
      },
      PROBE_TIMEOUT_MS,
    );
  },
);
