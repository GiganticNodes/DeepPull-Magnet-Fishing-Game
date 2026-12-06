import { AnimTrack, type AppBase, type ContainerResource } from 'playcanvas';
import { use } from 'react';

import { useEngine } from '../engine/host/engine-context.ts';
import { parseLocation, type LocationData } from '../systems/locations/location-data.ts';
import { loadTrackerOf } from './load-tracker.ts';
import {
  assetUrl,
  locationPath,
  modelSlotOf,
  type LocationSlug,
  type ModelSlotId,
} from './manifest.ts';
import { markNightLights } from './night-glow.ts';

/**
 * Loads the models of the manifest into the engine (ADR 0010). Only the lazily loaded world
 * imports this module, so the engine stays out of the landing bundle (ADR 0003). Files are
 * Meshopt compressed by the asset pipeline (CLAUDE.md 10) and carry KTX2 textures (Basis
 * Universal, ADR 0008) or PNG ones; the host sets up both decoders
 * (`engine/assets/decoders.ts`). Each file is requested once per visit and engine host.
 */

/**
 * A loaded model: PlayCanvas's container of the GLB. It is shared by every placement: call
 * `instantiateRenderEntity()` for each one (three's `SkeletonUtils.clone`), and read its meshes,
 * materials, and animation tracks from `renders`, `materials`, and `animations`.
 */
export type LoadedModel = ContainerResource;

/** One animation of a loaded model: its track and the extras of its glTF animation. */
export interface ModelAnimation {
  readonly track: AnimTrack;
  /**
   * The `extras` of the glTF animation (three's `clip.userData`), as the file has them: the
   * player's gait clips carry their ground `speed` there. Undefined when the file has none.
   */
  readonly extras?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The animations of a loaded model, in the order of the file, with the glTF extras of each.
 * PlayCanvas's GLB parser keeps an animation's extras only in the raw glTF of the container
 * (`data.gltf`, which is not part of its typed surface), so they are read from there with every
 * step checked. Assets without a track are skipped.
 */
export function modelAnimations(model: Pick<LoadedModel, 'animations'>): ModelAnimation[] {
  const data: unknown = (model as { readonly data?: unknown }).data;
  const gltf = isRecord(data) ? data.gltf : undefined;
  const animations = isRecord(gltf) && Array.isArray(gltf.animations) ? gltf.animations : [];
  const found: ModelAnimation[] = [];
  for (const [index, asset] of model.animations.entries()) {
    const track = asset.resource;
    if (!(track instanceof AnimTrack)) continue;
    const animation: unknown = animations[index];
    found.push({ track, extras: isRecord(animation) ? animation.extras : undefined });
  }
  return found;
}

/** The animation tracks of a loaded model, in the order of the file. */
export function modelTracks(model: Pick<LoadedModel, 'animations'>): AnimTrack[] {
  return modelAnimations(model).map((animation) => animation.track);
}

/**
 * One promise per URL and application: a model's meshes and textures live on the graphics device
 * of the application that loaded it. A failed load resolves to undefined: the scene draws nothing
 * in its place and the stand-in check lists it (`fallback-report.ts`).
 */
const loadsByApp = new WeakMap<AppBase, Map<string, Promise<LoadedModel | undefined>>>();

/** Loads a model file once per application. */
export function loadModel(app: AppBase, url: string): Promise<LoadedModel | undefined> {
  let loads = loadsByApp.get(app);
  if (loads === undefined) {
    loads = new Map();
    loadsByApp.set(app, loads);
  }
  let pending = loads.get(url);
  if (pending === undefined) {
    pending = new Promise<LoadedModel | undefined>((resolve) => {
      app.assets.loadFromUrl(url, 'container', (error, asset) => {
        const resource = asset?.resource;
        if (error !== null || resource === undefined) {
          if (import.meta.env.DEV) console.warn(`The model ${url} could not be loaded.`, error);
          resolve(undefined);
          return;
        }
        // A model's night lights (lit windows) follow the night, never the day (`night-glow.ts`).
        markNightLights(app.graphicsDevice, resource);
        resolve(resource);
      });
    });
    // The loading screen waits for every file of the application (`load-tracker.ts`).
    loadTrackerOf(app).track(url, pending, (model) => model === undefined);
    loads.set(url, pending);
  }
  return pending;
}

const layouts = new Map<LocationSlug, Promise<LocationData>>();

/**
 * Loads and checks the layout of a location once (`/assets/locations/<slug>.json`). Rejects when
 * the file is missing or does not follow the contract, so the caller keeps the region's own
 * scenery. The application that asked first counts the request for its loading screen.
 */
export function loadLocation(slug: LocationSlug, app?: AppBase): Promise<LocationData> {
  let pending = layouts.get(slug);
  if (pending === undefined) {
    const url = assetUrl(locationPath(slug));
    pending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`The layout of ${slug} answered ${response.status}.`);
      return parseLocation(await response.json(), slug);
    });
    if (app !== undefined) loadTrackerOf(app).track(url, pending);
    layouts.set(slug, pending);
  }
  return pending;
}

/**
 * The model of a slot, or undefined when the slot has no file or its file failed to load. No
 * request is made for a slot that is not available. While an available file loads, the
 * component suspends: its boundary draws nothing meanwhile, never a primitive stand-in (the
 * loading screen covers the start, `systems/world-readiness.ts`). Must render inside an
 * `EngineCanvas`.
 */
export function useSlotModel(id: ModelSlotId): LoadedModel | undefined {
  const { app } = useEngine();
  const slot = modelSlotOf(id);
  // `use` may be called conditionally: an unavailable slot never loads anything.
  return slot.available ? use(loadModel(app, assetUrl(slot.path))) : undefined;
}
