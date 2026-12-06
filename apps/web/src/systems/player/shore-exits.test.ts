import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { STRUCTURE_ASSETS } from '@deeppull/game-data';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { Vec3, type Mat4 } from 'playcanvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  identity,
  localMatrix,
  multiply,
  parseGlb,
  type Matrix,
} from '../../assets/glb-geometry.ts';
import { LOCATION_SLUGS, locationPath, type LocationSlug } from '../../assets/manifest.ts';
import type { PhysicsApi } from '../../engine/physics/physics-context.ts';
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
import { SwimStep, type SwimMotion } from '../../entities/player/swim-step.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import { colliderLevelIndex, placementMatrix } from '../../scenes/lake/location-build.ts';
import { createSolidCollider, measuredShape } from '../../scenes/world/solid-colliders.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import {
  STEP_METERS,
  frameOf,
  frameToWorld,
  insideOutline,
  locationDisc,
  parseLocation,
  placementWorldYaw,
  type FramePoint,
  type LocationData,
} from '../locations/location-data.ts';
import { solidGroups } from '../collision/collision-groups.ts';
import { placeSolid } from '../collision/solid-placement.ts';
import { LOCATION_ASSET_SOLIDS } from '../collision/solid-rules.ts';
import { headingOf } from '../world-layout.ts';
import { WALK_OFFSET_METERS, WalkMover } from './walk-move.ts';
import { playerWater, waterTopSpeed } from './water-state.ts';

/**
 * Nobody is ever trapped in the water (bug 58). Along the whole shore of every location, a
 * swimmer heading straight for the bank, with the real swim, wade, walk, and climb out of the
 * game (`SwimStep`, the character controller of `PlayerRig`, Space pressed whenever a ledge can be
 * climbed) on colliders built from the shipped models the way `buildLocation` builds them,
 * either walks out up the bank or climbs out onto a ledge. No stretch of shore longer than
 * `MAX_STRETCH_METERS` may lack such an exit. Before, the steep earth bank and the higher quarry
 * ledges at Quarry Lake (1.25 to 1.34 m over the water) had none: the swimmer was stuck there.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const STEP = 1 / 60;
/** Approaches are tried every this many meters along the shore. */
const SPACING_METERS = 2;
/** The longest stretch of shore without an exit, in meters. */
const MAX_STRETCH_METERS = 15;
/** A swimmer starts at most this far out from the shore point, in meters. */
const START_OUT_METERS = 4;
/** Shore this close to the rim of a location's disc is where a river or the creek runs out. */
const RIM_MARGIN_METERS = 4;
/** An approach gives up after this long, in seconds. */
const GIVE_UP_SECONDS = 14;
/** Out of the water: dry and at least this far past the waterline, in meters. */
const OUT_METERS = 0.6;

/** Triangles of one level of a GLB, in the model's frame. */
interface LevelMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** Every level of a shipped GLB (nodes named `<name>_LOD<n>`), finest first (as `deck-walk`). */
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

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly location: MountedLocation;
  /** The colliders of the location's solid placements (boulders, rock clusters, trees). */
  readonly solids: ReadonlySet<number>;
}

/**
 * A location's ground and structures, at the levels `buildLocation` collides with, and its
 * solid placements as `locationSolids` places them in the game (a boulder on a ledge's top
 * leaves no room to climb out there).
 */
async function scene(slug: LocationSlug): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const data = layout(slug);
  const frame = frameOf(data);
  const handles = new Set<number>();
  const groundLevels = await levelsOf(data.groundModel);
  const ground = groundLevels[colliderLevelIndex(groundLevels.length, 'ground')];
  if (ground !== undefined) {
    const matrix = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1);
    handles.add(
      world.createCollider(R.ColliderDesc.trimesh(placed(ground, matrix), ground.indices)).handle,
    );
  }
  for (const placement of data.placements) {
    if (!STRUCTURE_ASSETS.has(placement.asset)) continue;
    const levels = await levelsOf(placement.model);
    const level = levels[colliderLevelIndex(levels.length, 'structure')];
    if (level === undefined) continue;
    const matrix = placementMatrix(frame, placement);
    handles.add(
      world.createCollider(R.ColliderDesc.trimesh(placed(level, matrix), level.indices)).handle,
    );
  }
  const solids = new Set<number>();
  const physics = { rapier: R, world } as unknown as PhysicsApi;
  for (const placement of data.placements) {
    const rule = LOCATION_ASSET_SOLIDS.get(placement.asset);
    if (rule === undefined) continue;
    const finest = (await levelsOf(placement.model))[0];
    if (finest === undefined) continue;
    const shape = measuredShape(finest, rule, () => finest);
    if (shape === undefined) continue;
    const at = frameToWorld(frame, placement.across, placement.toward);
    const solid = placeSolid(shape, {
      x: at.x,
      y: placement.up,
      z: at.z,
      yaw: placementWorldYaw(frame, placement.rotationY),
      scale: placement.scale,
    });
    if (solid === undefined) continue;
    const collider = createSolidCollider(physics, solid, solidGroups(rule.size));
    if (collider !== undefined) solids.add(collider.handle);
  }
  world.step();
  const location: MountedLocation = {
    data,
    frame,
    stance: undefined,
    approach: undefined,
    colliders: handles,
  };
  return { R, world, location, solids };
}

/** A point of the shore, in the location's frame, with the way onto the land. */
interface ShorePoint {
  /** Meters along the outline from its first point. */
  readonly along: number;
  readonly across: number;
  readonly toward: number;
  /** Unit normal out of the water, in the frame. */
  readonly outAcross: number;
  readonly outToward: number;
}

/** Points every `SPACING_METERS` along the outline, leaving out where it follows the disc's rim. */
function shorePoints(location: MountedLocation): { points: ShorePoint[]; length: number } {
  const outline = location.data.water.outline;
  const radius = locationDisc(location.frame).radius;
  // Counter-clockwise outlines have the land on the right of each edge.
  let area = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index] as FramePoint;
    const b = outline[(index + 1) % outline.length] as FramePoint;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const side = area > 0 ? 1 : -1;
  const points: ShorePoint[] = [];
  let along = 0;
  let next = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index] as FramePoint;
    const b = outline[(index + 1) % outline.length] as FramePoint;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    while (next <= along + length) {
      const share = (next - along) / length;
      const across = a[0] + dx * share;
      const toward = a[1] + dz * share;
      if (Math.hypot(across, toward) < radius - RIM_MARGIN_METERS) {
        points.push({
          along: next,
          across,
          toward,
          outAcross: (side * dz) / length,
          outToward: (-side * dx) / length,
        });
      }
      next += SPACING_METERS;
    }
    along += length;
  }
  return { points, length: along };
}

/** The bed under a frame point (the location's ground), or undefined. */
function bedAt({ R, world, location }: Scene, across: number, toward: number): number | undefined {
  const { x, z } = frameToWorld(location.frame, across, toward);
  const ray = new R.Ray({ x, y: 40, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 80, true, undefined, undefined, undefined, undefined, (collider) =>
    location.colliders.has(collider.handle),
  );
  return hit === null ? undefined : 40 - hit.timeOfImpact;
}

/** How an approach ended. */
type Outcome = 'walked' | 'climbed' | 'stuck';

/**
 * A swimmer (or a wader, where the water is shallow) from up to `START_OUT_METERS` out, pushing
 * straight at the bank with the game's swim, walk, and climb out, Space pressed at a ledge.
 */
function approach(where: Scene, shore: ShorePoint, swim: SwimStep): Outcome {
  const { R, world, location } = where;
  const level = location.data.water.level;
  const outline = location.data.water.outline;
  // The start: as far out as the water reaches (up to the limit), in water.
  let out = 0.5;
  for (let meters = 0.5; meters <= START_OUT_METERS; meters += 0.25) {
    const across = shore.across - shore.outAcross * meters;
    const toward = shore.toward - shore.outToward * meters;
    if (!insideOutline(outline, across, toward)) break;
    out = meters;
  }
  const across = shore.across - shore.outAcross * out;
  const toward = shore.toward - shore.outToward * out;
  const start = frameToWorld(location.frame, across, toward);
  const bed = bedAt(where, across, toward) ?? level - 5;
  const startY = Math.max(bed, level - 1.4);
  const onLand = frameToWorld(
    location.frame,
    shore.across + shore.outAcross,
    shore.toward + shore.outToward,
  );
  const heading = headingOf(onLand.x - start.x, onLand.z - start.z);
  const shoreWorld = frameToWorld(location.frame, shore.across, shore.toward);
  const outX = onLand.x - shoreWorld.x;
  const outZ = onLand.z - shoreWorld.z;

  const body = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, startY, start.z),
  );
  const capsule = world.createCollider(
    R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setTranslation(
      0,
      CAPSULE_CENTER,
      0,
    ),
    body,
  );
  const controller = world.createCharacterController(WALK_OFFSET_METERS);
  controller.enableAutostep(STEP_METERS, 0.15, false);
  controller.enableSnapToGround(0.4);
  controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  controller.setSlideEnabled(true);
  const mover = new WalkMover(world);
  const keep = (collider: RapierCollider) =>
    location.colliders.has(collider.handle) || where.solids.has(collider.handle);
  swim.reset();
  world.step();
  const motion: SwimMotion = { heading, yaw: heading, velocity: { x: 0, z: 0 }, fallSpeed: 0 };
  const axes = { x: 0, y: 1 };
  let outcome: Outcome = 'stuck';
  let climbed = false;
  try {
    for (let index = 0; index < GIVE_UP_SECONDS / STEP; index += 1) {
      // Space at a ledge in reach (`space-key.ts`).
      if (swim.canClimb) swim.climbPrompt.onInteract();
      const from = body.translation();
      const swam = swim.step({ rigid: body, capsule, controller, keep }, motion, axes, false, STEP);
      if (playerWater.climbSeconds >= 0) climbed = true;
      if (!swam) {
        const speed = waterTopSpeed(playerWater.mode, WALK_SPEED, WALK_SPEED, WALK_SPEED * 2);
        motion.fallSpeed = Math.min(motion.fallSpeed + GRAVITY * STEP, 30);
        const desired = {
          x: Math.sin(heading) * speed * STEP,
          y: -motion.fallSpeed * STEP,
          z: Math.cos(heading) * speed * STEP,
        };
        const moved = mover.move(controller, capsule, desired, STEP, keep);
        if (moved.grounded) motion.fallSpeed = 0;
        body.setNextKinematicTranslation({
          x: from.x + moved.x,
          y: from.y + moved.y,
          z: from.z + moved.z,
        });
      }
      world.step();
      const at = body.translation();
      const past =
        ((at.x - shoreWorld.x) * outX + (at.z - shoreWorld.z) * outZ) /
        Math.max(1e-6, Math.hypot(outX, outZ));
      if (
        playerWater.mode === 'dry' &&
        playerWater.climbSeconds < 0 &&
        at.y >= level + 0.05 &&
        past >= OUT_METERS
      ) {
        outcome = climbed ? 'climbed' : 'walked';
        break;
      }
    }
  } finally {
    world.removeCharacterController(controller);
    world.removeRigidBody(body);
    swim.reset();
  }
  return outcome;
}

/** The result of every approach along a location's shore. */
interface ShoreAudit {
  readonly length: number;
  readonly results: readonly { readonly shore: ShorePoint; readonly outcome: Outcome }[];
  /** The longest stretches of shore without an exit, longest first: [from, to, meters]. */
  readonly gaps: readonly (readonly [number, number, number])[];
}

function audit(where: Scene): ShoreAudit {
  const swim = new SwimStep(where.world, where.R);
  const { points, length } = shorePoints(where.location);
  const results = points.map((shore) => ({ shore, outcome: approach(where, shore, swim) }));
  // Runs of neighbouring approaches that found no exit (a run may wrap past the outline's start).
  const runs: { from: number; to: number }[] = [];
  for (const { shore, outcome } of results) {
    const last = runs.at(-1);
    if (outcome !== 'stuck') continue;
    if (last !== undefined && shore.along - last.to <= SPACING_METERS * 1.5) last.to = shore.along;
    else runs.push({ from: shore.along, to: shore.along });
  }
  const first = runs[0];
  const last = runs.at(-1);
  if (runs.length > 1 && first !== undefined && last !== undefined) {
    if (length - last.to + first.from <= SPACING_METERS * 1.5) {
      first.from = last.from - length;
      runs.pop();
    }
  }
  const gaps = runs
    .map(({ from, to }) => [from, to, to - from + SPACING_METERS] as const)
    .sort((a, b) => b[2] - a[2]);
  return { length, results, gaps };
}

describe('every shore has a way out of the water (bug 58)', () => {
  const audits = new Map<LocationSlug, ShoreAudit>();
  beforeAll(async () => {
    for (const slug of LOCATION_SLUGS) {
      const where = await scene(slug);
      useLocationStore.setState({ loaded: { [slug]: where.location } });
      audits.set(slug, audit(where));
    }
  }, 600_000);
  afterAll(() => {
    useLocationStore.setState({ loaded: {} });
  });

  for (const slug of LOCATION_SLUGS) {
    it(`${slug}: an exit at least every ${MAX_STRETCH_METERS} m of shore`, () => {
      const result = audits.get(slug);
      expect(result).toBeDefined();
      if (result === undefined) return;
      const walked = result.results.filter((r) => r.outcome === 'walked').length;
      const climbed = result.results.filter((r) => r.outcome === 'climbed').length;
      const stuck = result.results.filter((r) => r.outcome === 'stuck');
      const line =
        `${slug}: ${result.length.toFixed(0)} m of outline, ${result.results.length} approaches: ` +
        `${walked} walked out, ${climbed} climbed out, ${stuck.length} stuck; longest gaps ` +
        result.gaps
          .slice(0, 4)
          .map(
            ([from, to, meters]) => `${meters.toFixed(0)} m (${from.toFixed(0)}..${to.toFixed(0)})`,
          )
          .join(', ') +
        `; stuck at ${stuck.map((r) => `[${r.shore.across.toFixed(1)}, ${r.shore.toward.toFixed(1)}]`).join(' ')}`;
      // The per location report, for the developer and the PR (`SHORE_AUDIT_OUT=<file>`).
      const report = process.env.SHORE_AUDIT_OUT;
      if (report !== undefined) appendFileSync(report, line + String.fromCharCode(10));
      expect(result.results.length).toBeGreaterThan(5);
      expect(
        result.gaps[0]?.[2] ?? 0,
        `${slug} longest stretch without an exit`,
      ).toBeLessThanOrEqual(MAX_STRETCH_METERS);
    });
  }
});
