import { readFileSync } from 'node:fs';
import path from 'node:path';

import { STRUCTURE_ASSETS } from '@deeppull/game-data';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { Vec3, type Mat4 } from 'playcanvas';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  identity,
  localMatrix,
  multiply,
  parseGlb,
  type Matrix,
} from '../../assets/glb-geometry.ts';
import { LOCATION_SLUGS, locationPath, type LocationSlug } from '../../assets/manifest.ts';
import {
  loadRapier,
  type Rapier,
  type RapierCollider,
  type RapierWorld,
} from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  WALK_SPEED,
} from '../../entities/player/on-foot.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import {
  colliderLevelIndex,
  placementMatrix,
  type ColliderKind,
} from '../../scenes/lake/location-build.ts';
import {
  STEP_METERS,
  frameOf,
  parseLocation,
  type LocationData,
} from '../locations/location-data.ts';
import { CameraHeight } from './camera-height.ts';
import { WALK_OFFSET_METERS, WalkMover } from './walk-move.ts';

/**
 * Walking on the decks of the locations (the Village Pond jetty, the Bridge Creek bridge, the
 * City River dock, and the crane pads of City River and Quarry Lake), on colliders built from the
 * shipped models the way `buildLocation` builds them, with the character controller of
 * `PlayerRig` (bug 53).
 * The structures used to collide with their coarsest level, whose decimated planks were tilted
 * by up to 5 cm each with holes between some of them: the body rose and fell about 3 cm along
 * every plank of the Village Pond jetty, and the camera, which aimed at the feet without any
 * smoothing, shook up and down with it.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const STEP = 1 / 60;

/** Triangles of one level of a GLB, in the model's frame. */
interface LevelMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** Every level of a shipped GLB (nodes named `<name>_LOD<n>`), finest first. */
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

/**
 * The walks over the decks, in each structure model's own frame (meters, +Y up, as the model
 * stands under its placement): from one end of its walkway to the other, clear of the benches,
 * bollards, and rails on it. The shore modules and the embankment are banks, not decks.
 */
const DECK_LINES: Readonly<Record<string, readonly (readonly [Point, Point])[]>> = {
  // From the bank along the planks to the bench at the far end.
  '/assets/models/landmarks/jetty-village-pond.glb': [
    [
      [0.1, 1.41, 2.8],
      [0.1, 1.41, -1.6],
    ],
    // Beside the rail, past the rope coil at the bank end.
    [
      [-0.4, 1.41, 1.75],
      [-0.4, 1.41, -1.6],
    ],
  ],
  // The roadway between the trusses, from ramp to ramp.
  '/assets/models/terrain/bridge-pond.glb': [
    [
      [0, 1.27, -4.7],
      [0, 1.27, 4.7],
    ],
  ],
  // The quay along the water, and the walk between the shed and the edge.
  '/assets/models/landmarks/dock-city-river.glb': [
    [
      [-9.8, 4.47, 2.05],
      [10, 4.47, 2.05],
    ],
    [
      [-2.4, 4.47, -2],
      [6.4, 4.47, -2],
    ],
  ],
  '/assets/models/landmarks/crane-pad.glb': [
    [
      [-3.6, 0.55, -1],
      [3.6, 0.55, -1],
    ],
  ],
  '/assets/models/locations/parts/quarry-lake-crane-pad.glb': [
    [
      [-3.6, 0.33, 0.2],
      [3.6, 0.33, 0.2],
    ],
  ],
};

type Point = readonly [number, number, number];

/** One walk over a structure: its collider and the line, in the world. */
interface Deck {
  readonly name: string;
  readonly collider: RapierCollider;
  readonly from: Vec3;
  readonly to: Vec3;
}

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly decks: readonly Deck[];
}

/** A location's ground and structures, their levels picked by `pick` as `buildLocation` does. */
async function scene(
  slug: LocationSlug,
  pick: (count: number, kind: ColliderKind) => number,
): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const data = layout(slug);
  const frame = frameOf(data);
  const groundLevels = await levelsOf(data.groundModel);
  const ground = groundLevels[pick(groundLevels.length, 'ground')];
  if (ground !== undefined) {
    const matrix = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1);
    world.createCollider(R.ColliderDesc.trimesh(placed(ground, matrix), ground.indices));
  }
  const decks: Deck[] = [];
  for (const placement of data.placements) {
    if (!STRUCTURE_ASSETS.has(placement.asset)) continue;
    const levels = await levelsOf(placement.model);
    const level = levels[pick(levels.length, 'structure')];
    if (level === undefined) continue;
    const matrix = placementMatrix(frame, placement);
    const collider = world.createCollider(
      R.ColliderDesc.trimesh(placed(level, matrix), level.indices),
    );
    for (const [index, [from, to]] of (DECK_LINES[placement.model] ?? []).entries()) {
      decks.push({
        name: `${placement.slug} ${index + 1}`,
        collider,
        from: matrix.transformPoint(new Vec3(...from)),
        to: matrix.transformPoint(new Vec3(...to)),
      });
    }
  }
  world.step();
  return { R, world, decks };
}

/** The top of `collider` under a point, from `top` down 1.5 m; undefined over nothing. */
function surfaceOf(
  R: Rapier,
  world: RapierWorld,
  collider: RapierCollider,
  x: number,
  top: number,
  z: number,
): number | undefined {
  const ray = new R.Ray({ x, y: top, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(
    ray,
    1.5,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (other) => other.handle === collider.handle,
  );
  return hit === null ? undefined : top - hit.timeOfImpact;
}

/** One walk over a deck: the feet height of every step the body stood on the deck and moved. */
interface DeckWalk {
  readonly feet: readonly number[];
  readonly meters: number;
}

/**
 * Walks the player's capsule with `PlayerRig`'s controller from `deck.from` toward `deck.to` at
 * `speed`, as far as the deck lets it (a bench or a rail may stop it), and back the same way.
 */
function walkDeck({ R, world }: Scene, deck: Deck, speed: number): DeckWalk | undefined {
  const start = surfaceOf(R, world, deck.collider, deck.from.x, deck.from.y + 0.5, deck.from.z);
  if (start === undefined) return undefined;
  const body = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(deck.from.x, start + 0.02, deck.from.z),
  );
  const capsule = world.createCollider(
    R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setTranslation(
      0,
      CAPSULE_CENTER,
      0,
    ),
    body,
  );
  // The controller of `PlayerRig`.
  const controller = world.createCharacterController(WALK_OFFSET_METERS);
  controller.enableAutostep(STEP_METERS, 0.15, false);
  controller.enableSnapToGround(0.4);
  controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  controller.setSlideEnabled(true);
  const mover = new WalkMover(world);
  world.step();
  const feet: number[] = [];
  let meters = 0;
  const dx = deck.to.x - deck.from.x;
  const dz = deck.to.z - deck.from.z;
  const length = Math.hypot(dx, dz);
  let fall = 0;
  for (const sign of [1, -1]) {
    for (let index = 0; index < Math.ceil(length / (speed * STEP)); index += 1) {
      const from = body.translation();
      fall = Math.min(fall + GRAVITY * STEP, 30);
      const desired = {
        x: ((sign * dx) / length) * speed * STEP,
        y: -fall * STEP,
        z: ((sign * dz) / length) * speed * STEP,
      };
      const moved = mover.move(controller, capsule, desired, STEP, () => true);
      if (moved.grounded) fall = 0;
      body.setNextKinematicTranslation({
        x: from.x + moved.x,
        y: from.y + moved.y,
        z: from.z + moved.z,
      });
      world.step();
      const at = body.translation();
      const under = surfaceOf(R, world, deck.collider, at.x, at.y + 0.5, at.z);
      const step = Math.hypot(at.x - from.x, at.z - from.z);
      // Only the steps on the deck that moved: a stop at a bench is not a bob.
      if (under !== undefined && Math.abs(under - at.y) < 0.1 && step > 0.2 * speed * STEP) {
        feet.push(at.y);
        meters += step;
      }
    }
  }
  world.removeCharacterController(controller);
  world.removeRigidBody(body);
  return { feet, meters };
}

/**
 * The up and down of a walk that is not the deck's own shape, in meters per meter walked: the
 * vertical travel of the feet beyond the travel of their 0.5 s average. A ramp, an arch, and a
 * stair give none (the average rises with them); a bob of 3 cm every 0.37 m gives about 0.15.
 */
function bobPerMeter({ feet, meters }: DeckWalk): number {
  const half = 15;
  const travel = (values: readonly number[]) =>
    values.slice(1).reduce((sum, value, index) => sum + Math.abs(value - (values[index] ?? 0)), 0);
  const average = feet.map((_, index) => {
    const window = feet.slice(Math.max(0, index - half), index + half + 1);
    return window.reduce((sum, value) => sum + value, 0) / window.length;
  });
  return (travel(feet) - travel(average)) / Math.max(meters, 1e-6);
}

/** The standard deviation of `values`, in meters. */
function spread(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

/** The feet heights through the on foot camera's smoothing, one physics step a frame. */
function cameraFeet(feet: readonly number[]): number[] {
  const height = new CameraHeight();
  return feet.map((y) => height.follow(y, STEP));
}

/** The largest change from one value to the next. */
function largestStep(values: readonly number[]): number {
  return values
    .slice(1)
    .reduce((most, value, index) => Math.max(most, Math.abs(value - (values[index] ?? 0))), 0);
}

describe('walking on the decks of the locations', () => {
  const now = new Map<LocationSlug, Scene>();
  const before = new Map<LocationSlug, Scene>();
  beforeAll(async () => {
    for (const slug of LOCATION_SLUGS) {
      now.set(slug, await scene(slug, colliderLevelIndex));
      // The level choice before bug 53, for the comparison: structures at their coarsest.
      before.set(
        slug,
        await scene(slug, (count, kind) =>
          kind === 'structure' ? count - 1 : colliderLevelIndex(count, kind),
        ),
      );
    }
  }, 60_000);

  it('builds every structure collider from the level it draws nearest', () => {
    expect(colliderLevelIndex(2, 'structure')).toBe(0);
    expect(colliderLevelIndex(3, 'structure')).toBe(0);
    expect(colliderLevelIndex(1, 'ground')).toBe(0);
    expect(colliderLevelIndex(3, 'ground')).toBe(1);
  });

  it('walks every deck as smoothly as flat ground, walking and running', () => {
    const walked = new Set<string>();
    for (const slug of LOCATION_SLUGS) {
      const where = now.get(slug);
      if (where === undefined) continue;
      for (const deck of where.decks) {
        for (const speed of [WALK_SPEED, RUN_SPEED]) {
          const walk = walkDeck(where, deck, speed);
          expect(walk, `${deck.name} has no deck under its start`).toBeDefined();
          if (walk === undefined) continue;
          // Most of the line is walked on the deck, there and back.
          expect(walk.meters, deck.name).toBeGreaterThan(deck.from.distance(deck.to) * 1.5);
          // Before: 0.14 to 0.19 m of up and down per meter on the Village Pond jetty.
          expect(bobPerMeter(walk), `${deck.name} at ${speed} m/s`).toBeLessThan(0.03);
          walked.add(deck.name);
        }
      }
    }
    expect([...walked].sort()).toEqual(
      [
        'city-river-crane-pad 1',
        'city-river-dock 1',
        'city-river-dock 2',
        'old-weight-limited-pond-bridge 1',
        'quarry-lake-crane-pad 1',
        'village-pond-jetty 1',
        'village-pond-jetty 2',
      ].sort(),
    );
  });

  it('keeps the camera height on the Village Pond jetty within a few millimeters', () => {
    const pond = now.get('village-pond');
    const coarse = before.get('village-pond');
    if (pond === undefined || coarse === undefined) throw new Error('Village Pond is not built.');
    expect(pond.decks.length).toBe(2);
    for (const [index, deck] of pond.decks.entries()) {
      for (const speed of [WALK_SPEED, RUN_SPEED]) {
        const walk = walkDeck(pond, deck, speed);
        if (walk === undefined) throw new Error(`${deck.name}: no deck`);
        // The body on the planks: within 5 mm of its mean height.
        expect(spread(walk.feet), deck.name).toBeLessThan(0.005);
        // The camera over it: within 2 mm, never a jump of more than 3 mm between frames.
        const shown = cameraFeet(walk.feet);
        expect(spread(shown.slice(30)), deck.name).toBeLessThan(0.002);
        expect(largestStep(shown), deck.name).toBeLessThan(0.003);

        // Before: the coarse planks bobbed the body, and the camera aimed at it unsmoothed.
        const old = coarse.decks[index];
        const oldWalk = old === undefined ? undefined : walkDeck(coarse, old, speed);
        if (oldWalk === undefined) throw new Error(`${deck.name}: no coarse deck`);
        expect(bobPerMeter(oldWalk)).toBeGreaterThan(0.1);
        expect(largestStep(oldWalk.feet)).toBeGreaterThan(0.006);
      }
    }
  });
});
