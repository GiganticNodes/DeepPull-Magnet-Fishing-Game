import { Color, StandardMaterial, type ContainerResource } from 'playcanvas';

import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';

/**
 * Wet ground in the rain (PRD 5.3): the roads, the paving, and the ground darken and shine as
 * the rain soaks them, and dry slowly after it (`stepWetness`). Materials of those surfaces are
 * registered here with their dry look; `setWetness` moves all of them between dry and soaked.
 * Only the uniforms of the materials change (their color and gloss), never their shaders, so a
 * shower costs no shader compiles. Purely visual: nothing here reads game state.
 */

/** What kind of surface a material is: how dark and how glossy it gets when soaked. */
export type WetKind = 'road' | 'paving' | 'ground';

/**
 * A soaked surface: its color multiplied by `albedo` (in sRGB, as material colors are; 0.8 is
 * about 0.6 in linear light) and its glossiness raised to `gloss` (0 to 1, PlayCanvas's one
 * minus roughness), so the grey sky shows in it as a sheen.
 */
export interface WetLook {
  readonly albedo: number;
  readonly gloss: number;
}

export const SOAKED: Readonly<Record<WetKind, WetLook>> = {
  road: { albedo: 0.78, gloss: 0.74 },
  paving: { albedo: 0.83, gloss: 0.62 },
  ground: { albedo: 0.87, gloss: 0.34 },
};

/** The multiplier of a surface's color at `wetness` (0 dry to 1 soaked). */
export function wetAlbedo(kind: WetKind, wetness: number): number {
  const w = Math.min(1, Math.max(0, wetness));
  return 1 + (SOAKED[kind].albedo - 1) * w;
}

/**
 * The `gloss` value of a material at `wetness`, from its dry value. A material whose gloss is
 * inverted (a glTF material: the value is its roughness) gets rougher toward `1 - gloss`
 * instead. A surface glossier than the soaked look keeps its own value.
 */
export function wetGloss(
  kind: WetKind,
  dryGloss: number,
  inverted: boolean,
  wetness: number,
): number {
  const w = Math.min(1, Math.max(0, wetness));
  const soaked = SOAKED[kind].gloss;
  if (inverted) {
    const goal = Math.min(dryGloss, 1 - soaked);
    return dryGloss + (goal - dryGloss) * w;
  }
  const goal = Math.max(dryGloss, soaked);
  return dryGloss + (goal - dryGloss) * w;
}

interface WetEntry {
  readonly material: StandardMaterial;
  readonly kind: WetKind;
  readonly dryDiffuse: Color;
  readonly dryGloss: number;
}

const entries = new Set<WetEntry>();
let wetness = 0;

function apply(entry: WetEntry, w: number): void {
  const { material, dryDiffuse } = entry;
  const albedo = wetAlbedo(entry.kind, w);
  material.diffuse = SCRATCH.set(
    dryDiffuse.r * albedo,
    dryDiffuse.g * albedo,
    dryDiffuse.b * albedo,
    dryDiffuse.a,
  );
  material.gloss = wetGloss(entry.kind, entry.dryGloss, material.glossInvert, w);
  material.update();
}

const SCRATCH = new Color();

/**
 * Lets a material get wet in the rain, from its look now (which must be its dry look). Returns
 * the function that takes it out again and gives it its dry look back.
 */
export function registerWetSurface(material: StandardMaterial, kind: WetKind): () => void {
  const entry: WetEntry = {
    material,
    kind,
    dryDiffuse: material.diffuse.clone(),
    dryGloss: material.gloss,
  };
  entries.add(entry);
  if (wetness > 0) apply(entry, wetness);
  return () => {
    if (!entries.delete(entry)) return;
    apply(entry, 0);
  };
}

/** The smallest change of wetness that is applied: the surfaces move in fine, quiet steps. */
const WETNESS_STEP = 0.01;

/** Moves every registered surface to `next` (0 dry to 1 soaked). */
export function setWetness(next: number): void {
  const w = Math.min(1, Math.max(0, next));
  const settled = (w === 0 || w === 1) && w !== wetness;
  if (!settled && Math.abs(w - wetness) < WETNESS_STEP) return;
  wetness = w;
  for (const entry of entries) apply(entry, w);
}

/** The wetness the surfaces show now. */
export function currentWetness(): number {
  return wetness;
}

/**
 * Lets the ground materials of a loaded model (a location's ground) get wet. Returns the
 * function that dries them and takes them out.
 */
export function registerWetModel(model: ContainerResource, kind: WetKind = 'ground'): () => void {
  const releases: (() => void)[] = [];
  for (const asset of model.materials) {
    const material: unknown = asset.resource;
    if (material instanceof StandardMaterial) releases.push(registerWetSurface(material, kind));
  }
  return () => {
    for (const release of releases) release();
  };
}

/**
 * The vertex colored material of the paving (the town square and its paths, the slabs of the
 * roadside lots): a copy of the placeholder material that gets wet, made dry from a material
 * that never does. It lives as long as its graphics device.
 */
export const WET_PAVING_MATERIAL = new SharedMaterial('wet-paving', (device) => {
  const material = VERTEX_COLOR_MATERIAL.get(device).clone();
  material.name = 'wet-paving';
  material.update();
  registerWetSurface(material, 'paving');
  return material;
});
