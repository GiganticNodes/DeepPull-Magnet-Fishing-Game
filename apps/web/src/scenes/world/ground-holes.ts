import { SHADERLANGUAGE_GLSL, type Material } from 'playcanvas';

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

/** The hole data every holed material shares: four floats per disc and per strip. */
const discs = new Float32Array(MAX_DISC_HOLES * 4);
const stripFrames = new Float32Array(MAX_STRIP_HOLES * 4);
const stripRanges = new Float32Array(MAX_STRIP_HOLES * 4);
let discCount = 0;
let stripCount = 0;

/** The materials that draw the holes; each gets the counts again whenever they change. */
const holedMaterials = new Set<Material>();

function applyUniforms(material: Material): void {
  // PlayCanvas names an array uniform by its first element. The arrays are shared by
  // reference, and array uniforms are uploaded at every draw, so only the counts need setting.
  material.setParameter('uHoleDiscs[0]', discs);
  material.setParameter('uHoleStripFrames[0]', stripFrames);
  material.setParameter('uHoleStripRanges[0]', stripRanges);
  material.setParameter('uHoleDiscCount', discCount);
  material.setParameter('uHoleStripCount', stripCount);
}

const holes = new Map<string, GroundHole>();

function upload(): void {
  discCount = 0;
  stripCount = 0;
  for (const hole of holes.values()) {
    if (hole.kind === 'disc') {
      if (discCount >= MAX_DISC_HOLES) continue;
      discs.set([hole.x, hole.z, hole.radius * hole.radius, 0], discCount * 4);
      discCount += 1;
    } else {
      if (stripCount >= MAX_STRIP_HOLES) continue;
      const forward = forwardOf(hole.heading);
      stripFrames.set([hole.x, hole.z, forward.x, forward.z], stripCount * 4);
      stripRanges.set(
        [hole.across[0], hole.across[1], hole.toward[0], hole.toward[1]],
        stripCount * 4,
      );
      stripCount += 1;
    }
  }
  for (const material of holedMaterials) applyUniforms(material);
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

/** The hole uniforms, declared after the varyings (the world position `vPositionW`). */
const FRAGMENT_DECLARATION = /* glsl */ `
uniform vec4 uHoleDiscs[${MAX_DISC_HOLES}];
uniform int uHoleDiscCount;
uniform vec4 uHoleStripFrames[${MAX_STRIP_HOLES}];
uniform vec4 uHoleStripRanges[${MAX_STRIP_HOLES}];
uniform int uHoleStripCount;
`;

/** The test at the start of every pass of the fragment shader (forward, shadow, depth). */
const FRAGMENT_START = /* glsl */ `
vec2 holeXZ = vPositionW.xz;
for (int i = 0; i < ${MAX_DISC_HOLES}; i++) {
  if (i >= uHoleDiscCount) break;
  vec2 d = holeXZ - uHoleDiscs[i].xy;
  if (dot(d, d) < uHoleDiscs[i].z) discard;
}
for (int i = 0; i < ${MAX_STRIP_HOLES}; i++) {
  if (i >= uHoleStripCount) break;
  vec2 d = holeXZ - uHoleStripFrames[i].xy;
  vec2 f = uHoleStripFrames[i].zw;
  float across = -d.x * f.y + d.y * f.x;
  float toward = d.x * f.x + d.y * f.y;
  vec4 r = uHoleStripRanges[i];
  if (across > r.x && across < r.y && toward > r.z && toward < r.w) discard;
}
`;

/**
 * A copy of `base` that does not draw inside the ground holes. All copies share one program:
 * the same user chunks of PlayCanvas's lit shader (ADR 0010; three's `onBeforeCompile`). The
 * copy lives as long as the page: holes reach it until then.
 */
export function createHoledMaterial<T extends Material>(base: T): T {
  // `clone` makes a material of the same class.
  const material = base.clone();
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('litUserDeclarationPS', FRAGMENT_DECLARATION);
  chunks.set('litUserMainStartPS', FRAGMENT_START);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  holedMaterials.add(material);
  applyUniforms(material);
  material.update();
  return material;
}
