/**
 * Graphics quality (ADR 0003). The player picks a preset in the settings; at runtime the world
 * may render below it when frames drop, never above it. Everything here is pure.
 */

export type Quality = 'low' | 'medium' | 'high';

/** From cheapest to richest. */
export const QUALITIES = ['low', 'medium', 'high'] as const satisfies readonly Quality[];

export function isQuality(value: unknown): value is Quality {
  return (QUALITIES as readonly unknown[]).includes(value);
}

/** What a preset changes. Scenes read the preset of the quality the world renders at now. */
export interface QualityPreset {
  /** Side of the sun's shadow map in texels; 0 turns shadows off. */
  readonly shadowMapSize: 0 | 1024 | 2048;
  /** Half the side of the square around the camera focus that receives shadows, in meters. */
  readonly shadowReach: number;
  /** Terrain chunks and area content within this many meters of the camera are shown. */
  readonly loadRadius: number;
  /** Fog starts here and hides everything at `loadRadius`, so the streaming edge never shows. */
  readonly fogNear: number;
  /** Share of scattered props (trees, rocks, tufts) that is drawn, 0 to 1. */
  readonly propDensity: number;
  /** Distances at which large props switch to their second and third level of detail. */
  readonly lodDistances: readonly [number, number];
  /** Side of each face of the environment map built from the Lightformers, in texels. */
  readonly environmentResolution: number;
}

export const QUALITY_PRESETS: Readonly<Record<Quality, QualityPreset>> = {
  low: {
    shadowMapSize: 0,
    shadowReach: 0,
    loadRadius: 260,
    fogNear: 90,
    propDensity: 0.35,
    lodDistances: [30, 90],
    environmentResolution: 32,
  },
  medium: {
    shadowMapSize: 1024,
    shadowReach: 30,
    loadRadius: 420,
    fogNear: 140,
    propDensity: 0.65,
    lodDistances: [50, 150],
    environmentResolution: 64,
  },
  high: {
    shadowMapSize: 2048,
    shadowReach: 45,
    loadRadius: 650,
    fogNear: 220,
    propDensity: 1,
    lodDistances: [80, 240],
    environmentResolution: 128,
  },
};

/** Props cast shadows up to this far past the reach of the shadow map. */
export const SHADOW_CAST_MARGIN_METERS = 10;

/**
 * How far from the camera props cast shadows on a preset, in meters on the ground; 0 without
 * shadows. The sun's shadow map covers only `shadowReach` around the point the camera looks at,
 * so farther casters would cost the shadow pass their triangles for shadows nobody sees.
 */
export function shadowCastDistance(preset: QualityPreset): number {
  return preset.shadowMapSize > 0 ? preset.shadowReach + SHADOW_CAST_MARGIN_METERS : 0;
}

/** What the browser says about the device. Every field may be missing. */
export interface DeviceHints {
  /** `navigator.hardwareConcurrency`: logical processor cores. */
  readonly cores: number | undefined;
  /** `navigator.deviceMemory`: gigabytes, rounded down (Chromium only). */
  readonly memoryGb: number | undefined;
  /** True on a touch screen without a fine pointer: phones and tablets. */
  readonly coarsePointer: boolean;
}

/**
 * A first preset from cheap hints, before any frame was drawn. It errs low: the runtime
 * adaptation lowers the quality on a slow device but never raises it above the setting.
 */
export function guessQuality(hints: DeviceHints): Quality {
  const { cores, memoryGb, coarsePointer } = hints;
  if (coarsePointer) {
    const weak = (cores !== undefined && cores <= 4) || (memoryGb !== undefined && memoryGb <= 4);
    return weak ? 'low' : 'medium';
  }
  if ((cores !== undefined && cores <= 2) || (memoryGb !== undefined && memoryGb <= 2)) {
    return 'low';
  }
  const strong = cores !== undefined && cores >= 12 && (memoryGb === undefined || memoryGb >= 8);
  return strong ? 'high' : 'medium';
}

/** Reads the hints of this browser. Each read is guarded: a missing API means no hint. */
export function readDeviceHints(): DeviceHints {
  let cores: number | undefined;
  let memoryGb: number | undefined;
  let coarsePointer = false;
  try {
    const nav = navigator as Navigator & { readonly deviceMemory?: number };
    cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined;
    memoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  } catch {
    // No navigator: no hints.
  }
  try {
    coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  } catch {
    // No media queries: assume a desktop.
  }
  return { cores, memoryGb, coarsePointer };
}

// Runtime adaptation: the engine's PerformanceMonitor reports a decline or an incline of the
// frame rate, and the world answers with one step of this policy (`adaptive-quality.ts` decides
// when a step is taken).

/** Device pixel ratios the canvas may render at, from sharpest to cheapest. */
export const DPR_STEPS = [1.75, 1.5, 1.25, 1] as const;

/**
 * The adaptation never renders below this share of the sharpest pixel ratio of the screen: a
 * canvas stretched further than that reads as a blurred picture. On a screen of ratio 2 it may
 * step from 1.75 to 1.5; on screens of ratio 1.5 and less it keeps the screen's own ratio.
 */
export const MIN_RENDER_SCALE = 0.85;

/** How the world renders now: a step of `DPR_STEPS` and a quality preset. */
export interface RenderBudget {
  readonly dprStep: number;
  readonly quality: Quality;
}

/** The pixel ratio of a step on a screen of the given ratio: never sharper than the screen. */
export function dprOf(step: number, deviceDpr: number): number {
  const wanted = DPR_STEPS[Math.min(Math.max(step, 0), DPR_STEPS.length - 1)] ?? 1;
  return Math.min(wanted, Math.max(1, deviceDpr));
}

/** The lowest pixel ratio the adaptation may use on a screen of the given ratio. */
export function dprFloor(deviceDpr: number): number {
  return Math.max(1, dprOf(0, deviceDpr) * MIN_RENDER_SCALE);
}

function rankOf(quality: Quality): number {
  return QUALITIES.indexOf(quality);
}

/** The cheaper of two presets. */
export function lowerOf(a: Quality, b: Quality): Quality {
  return rankOf(a) <= rankOf(b) ? a : b;
}

/**
 * One step down after a frame rate decline: a lower preset first (shadows, scattered props,
 * level of detail, load radius), and only at the lowest preset a lower pixel ratio, never below
 * `dprFloor`. Steps that would not change the pixel ratio on this screen are skipped.
 */
export function declineBudget(budget: RenderBudget, deviceDpr: number): RenderBudget {
  const rank = rankOf(budget.quality);
  const lower = QUALITIES[rank - 1];
  if (lower !== undefined) return { ...budget, quality: lower };
  const current = dprOf(budget.dprStep, deviceDpr);
  const floor = dprFloor(deviceDpr);
  for (let step = budget.dprStep + 1; step < DPR_STEPS.length; step += 1) {
    const ratio = dprOf(step, deviceDpr);
    if (ratio < floor - 1e-9) break;
    if (ratio < current) return { ...budget, dprStep: step };
  }
  return budget;
}

/**
 * One step up after the frame rate recovered, in the reverse order of a decline: the pixel
 * ratio first, back to the sharpest of the screen, then the preset, up to `ceiling` (the
 * player's setting).
 */
export function inclineBudget(
  budget: RenderBudget,
  ceiling: Quality,
  deviceDpr: number,
): RenderBudget {
  const current = dprOf(budget.dprStep, deviceDpr);
  for (let step = budget.dprStep - 1; step >= 0; step -= 1) {
    if (dprOf(step, deviceDpr) > current) return { ...budget, dprStep: step };
  }
  const rank = rankOf(budget.quality);
  const higher = QUALITIES[rank + 1];
  if (higher !== undefined && rank < rankOf(ceiling)) return { ...budget, quality: higher };
  return budget;
}

/**
 * A budget whose pixel ratio is back at the sharpest of the screen when it sits below the floor
 * (a screen that changed its ratio, or a step from an older policy); the preset is kept.
 */
export function withinFloor(budget: RenderBudget, deviceDpr: number): RenderBudget {
  return dprOf(budget.dprStep, deviceDpr) < dprFloor(deviceDpr) - 1e-9
    ? { ...budget, dprStep: 0 }
    : budget;
}
