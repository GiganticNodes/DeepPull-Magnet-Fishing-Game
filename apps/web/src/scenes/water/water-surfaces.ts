import { BoundingBox, Entity, MeshInstance, type AppBase } from 'playcanvas';

import { meshFromArrays, type MeshArrays } from '../../engine/scene/mesh-data.ts';
import { shoreBand } from './shore-band.ts';
import {
  SWELL_SCALE,
  WATER_STYLES,
  linearOfHex,
  type WaterStyle,
  type WaterStyleId,
} from './water-look.ts';
import {
  BAND_SORT_DISTANCE,
  WATER_SORT_DISTANCE,
  bandMaterial,
  waterMaterial,
} from './water-material.ts';

/**
 * Every water surface of the game is made here (`createWaterSurface`): a location's lake, pond,
 * river, or creek, the channels of the region, and a placeholder lake. Each draws with the shared material of `water-material.ts` and carries its own look
 * as uniforms of its mesh instance (its style, its shore, its flow), and joins the registry the
 * rig (`WaterRig.tsx`) walks every frame to move its waves and pick its tier. A surface with
 * a shore band gets it as a child entity.
 */

/** The shore around a surface, for the reflection of its trees or walls. */
export type WaterBasin =
  | { readonly kind: 'round'; readonly x: number; readonly z: number; readonly radius: number }
  | {
      readonly kind: 'channel';
      readonly x: number;
      readonly z: number;
      /** Unit direction of the channel. */
      readonly ax: number;
      readonly az: number;
      readonly halfWidth: number;
    };

export interface WaterSurfaceSpec {
  readonly name: string;
  readonly style: WaterStyleId;
  /** Height of the water, in meters: the shore band reads the ground's height above it. */
  readonly level: number;
  readonly basin: WaterBasin;
  /** True to draw the wet band along the shore (only where the shore is the surface's edge). */
  readonly band: boolean;
}

/** A surface as the rig sees it. */
export interface WaterEntry {
  readonly app: AppBase;
  readonly entity: Entity;
  readonly instance: MeshInstance;
  /** The shore band's entity, a child of `entity`, if the surface has one. */
  readonly band: Entity | undefined;
  /**
   * Whether the band is switched on, its own flag (`showBand`). Not `band.enabled`, which reads
   * false while an ancestor is hidden (a location out of sight): a band left on under a hidden
   * location would show again with it, before the rig knows whether the scene maps are there.
   */
  bandShown: boolean;
  readonly spec: WaterSurfaceSpec;
  readonly style: WaterStyle;
  /**
   * Wave layer offsets, written by the rig each frame (the instance holds both halves by
   * reference): the two wave layers (`uWaterOffsets`), then the swell (`uWaterSwell`). Each
   * offset wraps at a whole tile of its own layer, so the wrap never shows.
   */
  readonly offsets: Float32Array;
}

const ENTRIES = new Set<WaterEntry>();

/** Every water surface in a scene now. */
export function waterEntries(): ReadonlySet<WaterEntry> {
  return ENTRIES;
}

/** The style's numbers as the shader's per surface uniforms. */
export function surfaceUniforms(
  style: WaterStyle,
  basin: WaterBasin,
): Readonly<Record<string, Float32Array>> {
  const deep = linearOfHex(style.deep);
  const shore = linearOfHex(style.shore);
  const round = basin.kind === 'round';
  return {
    uWaterShape: new Float32Array([
      1 / style.waveTiles[0],
      1 / style.waveTiles[1],
      style.waveStrength,
      1 / (style.waveTiles[0] * SWELL_SCALE),
    ]),
    uWaterAxis: new Float32Array([
      round ? 1 : basin.ax,
      round ? 0 : basin.az,
      round ? 0 : 1,
      style.gloss,
    ]),
    uWaterDeep: Float32Array.from(deep),
    uWaterAbsorb: Float32Array.from(style.absorption),
    uWaterShore: new Float32Array([...shore, style.shoreHeight]),
    uWaterBasin: new Float32Array([
      basin.x,
      basin.z,
      round ? basin.radius : basin.halfWidth,
      style.shoreSetback,
    ]),
    uWaterEdge: new Float32Array([style.softEdge, style.foam, style.refraction, style.f0]),
  };
}

/** How high the shore band floats over the water, and how high up the bank the ground is wet. */
const BAND_WET_HEIGHT = 0.32;
const BAND_LIFT = BAND_WET_HEIGHT + 0.06;
/** How far the wet ground may lie from the band's own pixel, in meters (the bank under it). */
const BAND_REACH = 3;
/** The wet ground keeps this share of its color. */
const BAND_DARKNESS = 0.58;

/** A built surface: add `entity` to the scene; `dispose` frees it and leaves the registry. */
export interface WaterSurfaceHandle {
  readonly entity: Entity;
  readonly dispose: () => void;
}

/**
 * Makes a water surface from `arrays` (in the entity's own space; the caller places the
 * entity) on the device of `app`, at the low tier until the rig picks its own.
 */
export function createWaterSurface(
  app: AppBase,
  arrays: MeshArrays,
  spec: WaterSurfaceSpec,
): WaterSurfaceHandle {
  const device = app.graphicsDevice;
  const style = WATER_STYLES[spec.style];
  const entity = new Entity(spec.name, app);
  const instance = new MeshInstance(meshFromArrays(device, arrays), waterMaterial(device, 'low'));
  instance.calculateSortDistance = () => WATER_SORT_DISTANCE;
  const offsets = new Float32Array(8);
  instance.setParameter('uWaterOffsets', offsets.subarray(0, 4));
  instance.setParameter('uWaterSwell', offsets.subarray(4, 8));
  for (const [name, value] of Object.entries(surfaceUniforms(style, spec.basin))) {
    instance.setParameter(name, value);
  }
  entity.addComponent('render', {
    meshInstances: [instance],
    castShadows: false,
    // The trees' shadows dim the sun's glint.
    receiveShadows: true,
  });

  let bandEntity: Entity | undefined;
  if (spec.band) {
    const shape = shoreBand(arrays.positions, arrays.indices ?? null, BAND_LIFT);
    if (shape.indices.length > 0) {
      const band = new MeshInstance(meshFromArrays(device, shape), bandMaterial(device));
      band.calculateSortDistance = () => BAND_SORT_DISTANCE;
      band.setParameter(
        'uWaterBand',
        new Float32Array([spec.level, BAND_WET_HEIGHT, BAND_REACH, BAND_DARKNESS]),
      );
      bandEntity = new Entity(`${spec.name}-shore-band`, app);
      bandEntity.addComponent('render', {
        meshInstances: [band],
        castShadows: false,
        receiveShadows: false,
      });
      // Off until the rig finds the scene maps it needs.
      bandEntity.enabled = false;
      entity.addChild(bandEntity);
    }
  }

  const entry: WaterEntry = {
    app,
    entity,
    instance,
    band: bandEntity,
    bandShown: false,
    spec,
    style,
    offsets,
  };
  ENTRIES.add(entry);
  return {
    entity,
    dispose() {
      ENTRIES.delete(entry);
      // The meshes go with their instances; the materials are shared and stay.
      entity.destroy();
    },
  };
}

/** Turns the band of a surface on or off (the rig: only while the scene maps are kept). */
export function showBand(entry: WaterEntry, shown: boolean): void {
  const band = entry.band;
  if (band === undefined || entry.bandShown === shown) return;
  band.enabled = shown;
  entry.bandShown = shown;
}

// Scratch of `distanceTo`.
const BOX = new BoundingBox();

/** Distance from `(x, y, z)` to the surface's world bounds, in meters (0 inside them). */
export function distanceTo(entry: WaterEntry, x: number, y: number, z: number): number {
  const mesh = entry.instance.mesh;
  if (mesh === null) return Infinity;
  BOX.setFromTransformedAabb(mesh.aabb, entry.entity.getWorldTransform());
  const min = BOX.getMin();
  const max = BOX.getMax();
  const dx = Math.max(min.x - x, 0, x - max.x);
  const dy = Math.max(min.y - y, 0, y - max.y);
  const dz = Math.max(min.z - z, 0, z - max.z);
  return Math.hypot(dx, dy, dz);
}

export type { WaterStyle };
