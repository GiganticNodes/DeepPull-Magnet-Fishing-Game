import { StandardMaterial, type GraphicsDevice, type Material } from 'playcanvas';

import { impostorSlotOf, type ModelSlotId } from '../../../assets/manifest.ts';
import {
  buildingCrossfade,
  nearLevelBounds,
  placedModelYields,
} from '../../../systems/placement/building-far.ts';
import type { QualityPreset } from '../../../systems/quality.ts';
import { LOD_CAMERA } from '../instancing.ts';
import { createFadeBandMaterial } from './fade-band.ts';

/**
 * The scene side of the buildings' far drawing (`systems/placement/building-far.ts`), shared by
 * the far batches (`BuildingImpostors`) and the near renderers they take over from (the lots,
 * the dressing's landmarks, Town's placed models):
 *
 * - Which models have their far drawing ready: an impostor loaded and its batches built. Until
 *   then (and for a model whose impostor failed) the near renderers draw as they always did.
 * - The copies of the dressing's landmarks, which stand on a lake's ground only once its
 *   location is mounted, reported by `WorldDressing` for the far batches.
 * - `FarFade`: the coarsest level of an instanced model fading out through the screen door over
 *   the crossfade, and its level bounds ending at the near reach.
 */

/** Farther than any distance in the world: the end of an endless band. */
const ENDLESS_METERS = 1e9;

/**
 * The alpha test a door needs on an opaque material: the screen door rides on PlayCanvas's alpha
 * test, which an opaque material skips. Below a texel's 8 bit step, so no opaque texel is cut.
 */
const DOOR_ALPHA_TEST = 1 / 512;

const ready = new Set<ModelSlotId>();
let readyVersion = 0;

/** Marks the far drawing of a model ready, or gone. */
export function setFarReady(model: ModelSlotId, on: boolean): void {
  if (ready.has(model) === on) return;
  if (on) ready.add(model);
  else ready.delete(model);
  readyVersion += 1;
}

/** True when a model's impostor is drawn far away, so its near levels may hand over to it. */
export function isFarReady(model: ModelSlotId): boolean {
  return ready.has(model);
}

/** A pose of a model copy on the ground. */
export interface FarCopy {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
}

const reported = new Map<string, readonly FarCopy[]>();
let reportedVersion = 0;

/**
 * Reports the copies of a model drawn by another renderer (`WorldDressing`) under `key`, for the
 * far batches; returns the call that withdraws them.
 */
export function reportFarCopies(
  key: string,
  model: ModelSlotId,
  copies: readonly FarCopy[],
): () => void {
  const full = `${model}|${key}`;
  reported.set(full, copies);
  reportedVersion += 1;
  return () => {
    if (reported.get(full) !== copies) return;
    reported.delete(full);
    reportedVersion += 1;
  };
}

/** A number that changes whenever any report does. */
export function reportedFarVersion(): number {
  return reportedVersion;
}

/** The reported copies of a model. */
export function reportedFarCopies(model: ModelSlotId): readonly FarCopy[] {
  const copies: FarCopy[] = [];
  for (const [key, list] of reported) {
    if (key.startsWith(`${model}|`)) copies.push(...list);
  }
  return copies;
}

/**
 * A copy of `base` that draws the instances from `bandFrom` meters on (on the ground, from the
 * camera) and lets the impostor take over its pixels through the screen door over the
 * crossfade of `preset` (`createFadeBandMaterial`). Opaque bases get the alpha test the door
 * needs. The caller destroys it.
 */
export function createFadeOutMaterial(
  device: GraphicsDevice,
  base: Material,
  preset: QualityPreset,
  bandFrom = 0,
): Material {
  const fade = buildingCrossfade(preset);
  const material = createFadeBandMaterial(
    device,
    base,
    bandFrom,
    ENDLESS_METERS,
    fade.from,
    fade.width,
  );
  if (material instanceof StandardMaterial && material.alphaTest <= 0) {
    material.alphaTest = DOOR_ALPHA_TEST;
    material.update();
  }
  return material;
}

/**
 * Writes a two-number uniform of a material in place: the blend passes of a blended material are
 * clones that share the source's arrays (`blend-passes.ts`, `Material.copy`), and PlayCanvas
 * compares vector uniforms by value on every draw, so all of them follow.
 */
export function setVec2(material: Material, name: string, x: number, y: number): void {
  const parameter = material.getParameter(name) as { data?: unknown } | undefined;
  const data = parameter?.data;
  if (data instanceof Float32Array && data.length === 2) {
    data[0] = x;
    data[1] = y;
    return;
  }
  material.setParameter(name, new Float32Array([x, y]));
}

/** Moves the door of a fade-out material to the crossfade of `preset`, or shuts it (`off`). */
export function setFadeOut(material: Material, preset: QualityPreset, off = false): void {
  const fade = buildingCrossfade(preset);
  setVec2(material, 'uFadeOut', off ? ENDLESS_METERS : fade.from, fade.width);
}

/**
 * True when Town's placed model of `model` at (`x`, `z`) stands aside for the far drawing this
 * frame, measured from the camera every distance material measures from (`LOD_CAMERA`), so the
 * hand over lands in the same frame as the far batches' band.
 */
export function placedModelHidden(
  model: ModelSlotId,
  x: number,
  z: number,
  preset: QualityPreset,
): boolean {
  const distance = Math.hypot(x - (LOD_CAMERA[0] ?? 0), z - (LOD_CAMERA[1] ?? 0));
  return placedModelYields(preset, distance, isFarReady(model));
}

/**
 * The fade-out of an instanced model's coarsest level (the lots' houses, the dressing's
 * landmarks): the level batches draw with `materials`, the last one swapped for a fade-out copy,
 * and their bounds come from `bounds`, which ends the coarsest level at the near reach once the
 * model's far drawing is ready. Until then its door stays shut and the bounds are unchanged.
 * Undefined for a model without an impostor.
 */
export class FarFade {
  readonly materials: readonly Material[];
  private readonly fade: Material;
  private preset: QualityPreset | undefined;
  private seen = -1;

  private readonly model: ModelSlotId;

  private constructor(model: ModelSlotId, materials: readonly Material[], fade: Material) {
    this.model = model;
    this.fade = fade;
    this.materials = [...materials.slice(0, -1), fade];
  }

  static of(
    device: GraphicsDevice,
    model: ModelSlotId,
    materials: readonly Material[],
    preset: QualityPreset,
  ): FarFade | undefined {
    const last = materials.at(-1);
    if (last === undefined || impostorSlotOf(model)?.available !== true) return undefined;
    const fade = createFadeOutMaterial(device, last, preset);
    setFadeOut(fade, preset, true);
    return new FarFade(model, materials, fade);
  }

  /** True when the model's readiness changed since the last `bounds`: the batches need a refill. */
  get stale(): boolean {
    return this.seen !== readyVersion;
  }

  /** The level bounds for `preset`, and the door moved to its crossfade. */
  bounds(bounds: readonly number[], preset: QualityPreset): number[] {
    const on = isFarReady(this.model);
    if (this.preset !== preset || this.stale) setFadeOut(this.fade, preset, !on);
    this.preset = preset;
    this.seen = readyVersion;
    return nearLevelBounds(bounds, preset, on);
  }

  dispose(): void {
    this.fade.destroy();
  }
}
