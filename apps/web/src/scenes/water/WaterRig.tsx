import { LAYERID_WORLD, type AppBase, type CameraComponent } from 'playcanvas';
import { useEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import type { Quality } from '../../systems/quality.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import {
  SWELL_SCALE,
  WATER_TIERS,
  mirroredSky,
  tierOf,
  waterLight,
  wantsSceneMaps,
  type Rgb,
  type WaterLightInput,
} from './water-look.ts';
import { RIPPLE_SLOTS, waterGlobals, waterMaterial } from './water-material.ts';
import { rainCoverage, type RipplePool } from './water-ripples.ts';
import { distanceTo, showBand, waterEntries, type WaterEntry } from './water-surfaces.ts';

/**
 * The frame work of the water of one view (`useWaterRig`): it moves every surface's waves (or
 * its flow), keeps the camera's copy of the scene's color and depth while water is near on a
 * preset that wants it, picks each surface's tier, lights the water from the sky of the view,
 * and packs the ripple rings of the frame. The world (`WorldWater`) runs it with its sky and its
 * rings, the cast magnet's among them. Presentation only.
 */

/** The water's clock wraps here, in seconds; the waves move by offsets that never jump. */
const CLOCK_WRAP = 3600;
/** The waves move this much slower for a player who asked for less motion. */
const REDUCED_MOTION_RATE = 0.35;
/** Breeze directions of the two wave layers on still water (unit vectors). */
const BREEZE_A: readonly [number, number] = [0.8, 0.6];
const BREEZE_B: readonly [number, number] = [-0.47, 0.88];
/** The sun's glint over the lit shader's specular, and how strong the rain rings are. */
const GLINT_GAIN = 1.6;
const RAIN_RING_BASE = 0.45;

/** What a view tells the rig about its sky each frame. */
export interface WaterSky {
  /** The color behind everything and the fog's color, sRGB 0 to 1. */
  readonly skyColor: Rgb;
  readonly fogColor: Rgb;
  readonly light: WaterLightInput;
  /** How hard it rains, 0 to 1. */
  readonly rain: number;
}

export interface WaterRigOptions {
  readonly quality: () => Quality;
  readonly sky: () => WaterSky;
  /** Fills the pool with this frame's rings; `time` is the water's unwrapped clock, in seconds. */
  readonly ripples: (pool: RipplePool, time: number, delta: number) => void;
  readonly pool: RipplePool;
}

/** The cameras holding the scene maps for the water, and whether the water wants them. */
export interface Held {
  cameras: Set<CameraComponent>;
  maps: boolean;
  time: number;
  /** Seconds since start, unwrapped, for the wave offsets. */
  clock: number;
}

// Scratch of the frame loop: the cameras that draw the world this frame.
const VIEWERS: CameraComponent[] = [];

/**
 * The cameras that will draw the water this frame: every enabled camera of the application that
 * renders the world layer, as PlayCanvas lists them. Not the host's active camera: a camera the
 * host swapped or destroyed between frames can still be the one it names.
 */
function worldViewers(app: AppBase, out: CameraComponent[]): CameraComponent[] {
  out.length = 0;
  for (const camera of app.systems.camera?.cameras ?? []) {
    if (camera.layers.includes(LAYERID_WORLD)) out.push(camera);
  }
  return out;
}

/**
 * Asks every camera of `wanted` for the scene's color and depth maps and lets go of the cameras
 * held before that no longer draw the water (a destroyed one too, so the depth layer's count
 * stays right). Returns true when every camera that draws the water holds both maps now:
 * PlayCanvas then grabs them for this frame's transparent layer, so a surface may sample them.
 */
export function holdMaps(held: Held, wanted: readonly CameraComponent[]): boolean {
  for (const camera of held.cameras) {
    if (wanted.includes(camera)) continue;
    camera.requestSceneColorMap(false);
    camera.requestSceneDepthMap(false);
    held.cameras.delete(camera);
  }
  for (const camera of wanted) {
    if (held.cameras.has(camera)) continue;
    camera.requestSceneColorMap(true);
    camera.requestSceneDepthMap(true);
    held.cameras.add(camera);
  }
  return (
    wanted.length > 0 &&
    wanted.every((camera) => camera.renderSceneColorMap && camera.renderSceneDepthMap)
  );
}

/**
 * The wave offsets of a surface after `clock` seconds (continuous time, never a step per tick),
 * written into its uniforms: the two wave layers in `out[0..3]`, the swell in `out[4..5]`. Each
 * wraps at a whole tile of its own layer, which the repeating texture never shows.
 */
export function waveOffsets(
  entry: Pick<WaterEntry, 'style' | 'spec'>,
  clock: number,
  out: Float32Array,
): void {
  const { style, spec } = entry;
  const [tileA, tileB] = style.waveTiles;
  let ax: number;
  let az: number;
  let bx: number;
  let bz: number;
  let sx: number;
  let sz: number;
  if (style.flowSpeed > 0 && spec.basin.kind === 'channel') {
    // Both layers run down the channel, the small one faster, with a little sideways wander.
    const { ax: fx, az: fz } = spec.basin;
    const a = style.flowSpeed * clock;
    const b = style.flowSpeed * 1.4 * clock;
    ax = fx * a - fz * style.drift * clock;
    az = fz * a + fx * style.drift * clock;
    bx = fx * b + fz * style.drift * 0.7 * clock;
    bz = fz * b - fx * style.drift * 0.7 * clock;
    // The long swell rolls down the channel too, slower than the ripples on it.
    sx = fx * style.flowSpeed * 0.7 * clock;
    sz = fz * style.flowSpeed * 0.7 * clock;
  } else {
    ax = BREEZE_A[0] * style.drift * clock;
    az = BREEZE_A[1] * style.drift * clock;
    bx = BREEZE_B[0] * style.drift * 1.7 * clock;
    bz = BREEZE_B[1] * style.drift * 1.7 * clock;
    sx = BREEZE_A[0] * style.drift * 0.6 * clock;
    sz = BREEZE_A[1] * style.drift * 0.6 * clock;
  }
  // The pattern sits at (p / tile + offset): to move it along d by s, the offset is -s / tile.
  const wrap = (value: number): number => value - Math.floor(value);
  out[0] = wrap(-ax / tileA);
  out[1] = wrap(-az / tileA);
  out[2] = wrap(-bx / tileB);
  out[3] = wrap(-bz / tileB);
  const tileSwell = tileA * SWELL_SCALE;
  out[4] = wrap(-sx / tileSwell);
  out[5] = wrap(-sz / tileSwell);
}

function stepSurfaces(
  app: AppBase,
  entries: readonly WaterEntry[],
  quality: Quality,
  maps: boolean,
  clock: number,
): void {
  const tier = tierOf(quality, maps);
  const material = waterMaterial(app.graphicsDevice, tier);
  const band = maps && WATER_TIERS[quality].wetBand;
  for (const entry of entries) {
    if (entry.instance.material !== material) entry.instance.material = material;
    showBand(entry, band);
    waveOffsets(entry, clock, entry.offsets);
  }
}

// Scratch of the frame loop.
const HORIZON: [number, number, number] = [0, 0, 0];
const ZENITH: [number, number, number] = [0, 0, 0];
const LIST: WaterEntry[] = [];

/** Runs the water of the view this component is mounted in. */
export function useWaterRig(options: WaterRigOptions): void {
  const { app } = useEngine();
  const reducedMotion = useReducedMotion();
  const held = useRef<Held>({ cameras: new Set(), maps: false, time: 0, clock: 0 });
  const latest = useRef(options);
  latest.current = options;

  // Let the camera's copies go when the view goes.
  useEffect(
    () => () => {
      holdMaps(held.current, []);
      held.current.maps = false;
    },
    [],
  );

  useFrame(({ camera }, delta) => {
    const { quality: qualityOf, sky: skyOf, ripples, pool } = latest.current;
    const state = held.current;
    const rate = reducedMotion ? REDUCED_MOTION_RATE : 1;
    state.clock += delta * rate;
    state.time = (state.time + delta * rate) % CLOCK_WRAP;

    LIST.length = 0;
    const at = camera.getPosition();
    let nearest = Infinity;
    for (const entry of waterEntries()) {
      if (entry.app !== app) continue;
      LIST.push(entry);
      if (entry.entity.enabled) nearest = Math.min(nearest, distanceTo(entry, at.x, at.y, at.z));
    }
    const quality = qualityOf();
    state.maps = wantsSceneMaps(quality, nearest, state.maps);
    // The surfaces sample the maps only while every camera that draws them holds both; else
    // (no water near, or a camera that cannot grab them) they draw with the low tier, no band.
    const ready = holdMaps(state, state.maps ? worldViewers(app, VIEWERS) : []);
    stepSurfaces(app, LIST, quality, ready, state.clock);
    if (LIST.length === 0) return;

    const globals = waterGlobals(app.graphicsDevice);
    const sky = skyOf();
    mirroredSky(sky.skyColor, sky.fogColor, HORIZON, ZENITH);
    globals.horizon.set(HORIZON);
    globals.zenith.set(ZENITH);
    const light = waterLight(sky.light);
    globals.light[0] = light;
    globals.light[1] = light * 0.85;
    globals.light[2] = GLINT_GAIN;
    globals.light[3] = Math.min(1, 0.12 + light * 0.88);
    const coverage = rainCoverage(sky.rain);
    globals.time[0] = state.time;
    globals.time[1] = coverage;
    globals.time[2] = coverage > 0 ? RAIN_RING_BASE + (1 - RAIN_RING_BASE) * sky.rain : 0;

    pool.beginFrame();
    ripples(pool, state.clock, delta);
    const slots = Math.min(RIPPLE_SLOTS, WATER_TIERS[quality].ripples);
    pool.pack(at.x, at.z, state.clock, globals.ripples, slots);
  });
}
