import { Vector4, type Material } from 'three';

import { forwardOf } from '../../systems/world-layout.ts';

/**
 * Where the region terrain does not draw, because a location or a channel draws its own ground
 * there (the seams of ADR 0008): the disc of every location whose ground is loaded, and the
 * corridors of the channels. The terrain material discards its fragments inside these holes;
 * the holes come and go with the scenes that fill them, so a location that fails to load leaves
 * the region terrain in place.
 */

/** A disc around a point of the ground. */
export interface DiscHole {
  readonly kind: 'disc';
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** A rectangle in a frame: `across` to the right of `heading`, `toward` along it. */
export interface StripHole {
  readonly kind: 'strip';
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly across: readonly [number, number];
  readonly toward: readonly [number, number];
}

export type GroundHole = DiscHole | StripHole;

export const MAX_DISC_HOLES = 6;
export const MAX_STRIP_HOLES = 4;

const discs = Array.from({ length: MAX_DISC_HOLES }, () => new Vector4());
const stripFrames = Array.from({ length: MAX_STRIP_HOLES }, () => new Vector4());
const stripRanges = Array.from({ length: MAX_STRIP_HOLES }, () => new Vector4());

/** The uniforms every holed material shares. */
const UNIFORMS = {
  uHoleDiscs: { value: discs },
  uHoleDiscCount: { value: 0 },
  uHoleStripFrames: { value: stripFrames },
  uHoleStripRanges: { value: stripRanges },
  uHoleStripCount: { value: 0 },
};

const holes = new Map<string, GroundHole>();

function upload(): void {
  let discCount = 0;
  let stripCount = 0;
  for (const hole of holes.values()) {
    if (hole.kind === 'disc') {
      const slot = discs[discCount];
      if (slot === undefined) continue;
      slot.set(hole.x, hole.z, hole.radius * hole.radius, 0);
      discCount += 1;
    } else {
      const frame = stripFrames[stripCount];
      const range = stripRanges[stripCount];
      if (frame === undefined || range === undefined) continue;
      const forward = forwardOf(hole.heading);
      frame.set(hole.x, hole.z, forward.x, forward.z);
      range.set(hole.across[0], hole.across[1], hole.toward[0], hole.toward[1]);
      stripCount += 1;
    }
  }
  UNIFORMS.uHoleDiscCount.value = discCount;
  UNIFORMS.uHoleStripCount.value = stripCount;
}

/** Opens a hole, or replaces the one with the same id. Returns a function that closes it. */
export function openGroundHole(id: string, hole: GroundHole): () => void {
  holes.set(id, hole);
  upload();
  return () => {
    if (holes.get(id) !== hole) return;
    holes.delete(id);
    upload();
  };
}

/** True where the terrain does not draw now: the same test the shader makes. */
export function insideGroundHoles(x: number, z: number): boolean {
  for (const hole of holes.values()) {
    if (hole.kind === 'disc') {
      if ((x - hole.x) ** 2 + (z - hole.z) ** 2 < hole.radius * hole.radius) return true;
      continue;
    }
    const forward = forwardOf(hole.heading);
    const dx = x - hole.x;
    const dz = z - hole.z;
    const across = -dx * forward.z + dz * forward.x;
    const toward = dx * forward.x + dz * forward.z;
    if (
      across > hole.across[0] &&
      across < hole.across[1] &&
      toward > hole.toward[0] &&
      toward < hole.toward[1]
    ) {
      return true;
    }
  }
  return false;
}

const VERTEX_HEAD = /* glsl */ `#include <common>
varying vec2 vHoleXZ;`;

const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
vHoleXZ = (modelMatrix * vec4(transformed, 1.0)).xz;`;

const FRAGMENT_HEAD = /* glsl */ `#include <common>
varying vec2 vHoleXZ;
uniform vec4 uHoleDiscs[${MAX_DISC_HOLES}];
uniform int uHoleDiscCount;
uniform vec4 uHoleStripFrames[${MAX_STRIP_HOLES}];
uniform vec4 uHoleStripRanges[${MAX_STRIP_HOLES}];
uniform int uHoleStripCount;`;

const FRAGMENT_BODY = /* glsl */ `#include <clipping_planes_fragment>
for (int i = 0; i < ${MAX_DISC_HOLES}; i++) {
  if (i >= uHoleDiscCount) break;
  vec2 d = vHoleXZ - uHoleDiscs[i].xy;
  if (dot(d, d) < uHoleDiscs[i].z) discard;
}
for (int i = 0; i < ${MAX_STRIP_HOLES}; i++) {
  if (i >= uHoleStripCount) break;
  vec2 d = vHoleXZ - uHoleStripFrames[i].xy;
  vec2 f = uHoleStripFrames[i].zw;
  float across = -d.x * f.y + d.y * f.x;
  float toward = d.x * f.x + d.y * f.y;
  vec4 r = uHoleStripRanges[i];
  if (across > r.x && across < r.y && toward > r.z && toward < r.w) discard;
}`;

/** A copy of `base` that does not draw inside the ground holes. All copies share one program. */
export function createHoledMaterial<T extends Material>(base: T): T {
  const material = base.clone();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_HEAD)
      .replace('#include <begin_vertex>', VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_HEAD)
      .replace('#include <clipping_planes_fragment>', FRAGMENT_BODY);
  };
  material.customProgramCacheKey = () => 'deeppull-ground-holes';
  return material;
}
