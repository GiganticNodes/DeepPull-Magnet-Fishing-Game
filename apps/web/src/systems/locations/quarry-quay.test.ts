import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { locationAvailable, locationPath } from '../../assets/manifest.ts';
import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import { CLIMB_MAX_ABOVE_WATER } from '../player/swim.ts';
import {
  frameOf,
  frameToWorld,
  insideOutline,
  parseLocation,
  type LocationData,
  type LocationFrame,
} from './location-data.ts';

/**
 * Quarry Lake's south apron ends at the water in a quay (bug 59). Its cobble and gravel apron
 * and the gravel road used to run on down a soft bank into the lake, which read as the road
 * overshooting into the water. Measured on the shipped ground model along the south shore, from
 * the drive past the crane pad: the ground is flat at the apron's height up to a sheer face, the
 * face drops to the lakebed edge within a few centimeters of run (no ramp), and its top is low
 * enough above the water for a swimmer to climb out onto it.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const SLUG = 'quarry-lake';

/**
 * The stretch of the south shore checked, in `across` meters: the whole quay between the corner
 * ledges (the pad stands at 2.5 to 10.5). Every half meter of it, so a gap between two cope blocks
 * where the gravel would run down a bank into the lake fails the test.
 */
const ACROSS_FROM = -18;
const ACROSS_TO = 18;
const ACROSS_STEP = 0.5;
/** Ground this deep under the apron is the lakebed edge at the foot of the face. */
const FOOT_BELOW_APRON = 1.2;
/** The most horizontal run the face may take from the apron to its foot: a wall, not a bank. */
const FACE_RUN_METERS = 0.4;
/**
 * How far behind the face the drawn water may still reach, along this north-south ray: the outline
 * lies 0.25 m under the bank (`outline_offset`, perpendicular to the face, hidden under the quay top
 * 0.6 m above the water), which is up to about 0.36 m along the ray where a face runs at 45 degrees.
 */
const DRY_BEHIND_FACE = 0.45;

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly data: LocationData;
  readonly frame: LocationFrame;
}

let scene: Scene | undefined;

beforeAll(async () => {
  if (!locationAvailable(SLUG)) return;
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(SLUG)), 'utf8')) as unknown;
  const data = parseLocation(raw, SLUG);
  const frame = frameOf(data);
  const geometry = await glbGeometry(
    readFileSync(path.join(PUBLIC, data.groundModel.replace(/^\//, ''))),
  );
  const elements = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1).data;
  const vertices = new Float32Array(geometry.positions.length);
  for (let at = 0; at + 2 < geometry.positions.length; at += 3) {
    const x = geometry.positions[at] ?? 0;
    const y = geometry.positions[at + 1] ?? 0;
    const z = geometry.positions[at + 2] ?? 0;
    for (let axis = 0; axis < 3; axis += 1) {
      vertices[at + axis] =
        (elements[axis] ?? 0) * x +
        (elements[4 + axis] ?? 0) * y +
        (elements[8 + axis] ?? 0) * z +
        (elements[12 + axis] ?? 0);
    }
  }
  const indices = Uint32Array.from(
    geometry.indices ?? Array.from({ length: vertices.length / 3 }, (_, index) => index),
  );
  world.createCollider(R.ColliderDesc.trimesh(vertices, indices));
  world.step();
  scene = { R, world, data, frame };
});

/** The top of the ground model at a frame point. */
function groundAt({ R, world, frame }: Scene, across: number, toward: number): number {
  const at = frameToWorld(frame, across, toward);
  const hit = world.castRay(
    new R.Ray({ x: at.x, y: 40, z: at.z }, { x: 0, y: -1, z: 0 }),
    80,
    true,
  );
  if (hit === null) throw new Error(`no ground at ${across}, ${toward}`);
  return 40 - hit.timeOfImpact;
}

interface ShoreProfile {
  readonly across: number;
  /** Toward of the last apron sample before the face, and the ground there. */
  readonly edge: number;
  readonly top: number;
  /** Toward of the first sample at the face's foot. */
  readonly foot: number;
}

/** Walks from the apron (toward -26) out over the water in 2 cm steps. */
function profileAt(scene: Scene, across: number): ShoreProfile {
  const step = 0.02;
  let edge = -26;
  let top = groundAt(scene, across, edge);
  for (let toward = -26; toward <= -14; toward += step) {
    const ground = groundAt(scene, across, toward);
    if (ground <= top - FOOT_BELOW_APRON) return { across, edge, top, foot: toward };
    if (ground >= top - 0.12) edge = toward;
    if (toward < -23) top = Math.max(top, ground);
  }
  throw new Error(`no lakebed in front of the apron at across ${across}`);
}

describe.skipIf(!locationAvailable(SLUG))('Quarry Lake quay', () => {
  it('ends the apron at a sheer face, never a bank running into the lake', () => {
    const current = scene;
    if (current === undefined) throw new Error('scene not built');
    const ramps: ShoreProfile[] = [];
    for (let across = ACROSS_FROM; across <= ACROSS_TO; across += ACROSS_STEP) {
      const profile = profileAt(current, across);
      if (profile.foot - profile.edge > FACE_RUN_METERS) ramps.push(profile);
    }
    expect(ramps).toEqual([]);
  });

  it('puts the drawn water against the face, with the quay top dry and climbable', () => {
    const current = scene;
    if (current === undefined) throw new Error('scene not built');
    const level = current.data.water.level;
    const outline = current.data.water.outline;
    const problems: string[] = [];
    for (let across = ACROSS_FROM; across <= ACROSS_TO; across += ACROSS_STEP) {
      const profile = profileAt(current, across);
      const aboveWater = profile.top - level;
      if (aboveWater <= 0.3 || aboveWater > CLIMB_MAX_ABOVE_WATER) {
        problems.push(`across ${across}: quay top ${aboveWater.toFixed(2)} m above the water`);
      }
      // The apron stays dry, the foot of the face is under the drawn water.
      if (insideOutline(outline, across, profile.edge - DRY_BEHIND_FACE)) {
        problems.push(`across ${across}: drawn water over the apron at ${profile.edge.toFixed(2)}`);
      }
      if (!insideOutline(outline, across, profile.foot + 0.05)) {
        problems.push(`across ${across}: no drawn water at the foot ${profile.foot.toFixed(2)}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
