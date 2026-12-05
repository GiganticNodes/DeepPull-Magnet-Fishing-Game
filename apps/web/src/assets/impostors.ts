import {
  ADDRESS_CLAMP_TO_EDGE,
  Asset,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  Texture,
  type AppBase,
} from 'playcanvas';
import { use } from 'react';

import { useEngine } from '../engine/host/engine-context.ts';
import { parseImpostorData, type ImpostorData } from './impostor-data.ts';
import { loadTrackerOf } from './load-tracker.ts';
import { assetUrl, impostorSlotOf, type ModelSlotId } from './manifest.ts';

/**
 * Loads the baked impostors of the manifest (`IMPOSTOR_SLOTS`): the JSON of a slot and its two
 * KTX2 atlases, once per application (their textures live on its graphics device). The albedo
 * atlas is sRGB and the normal atlas linear; both carry the bake's own mipmap chain and are
 * clamped at their edges. A failed load resolves to undefined: the far band then draws nothing
 * and the file shows in the stand-in check. The loading screen counts every file
 * (`load-tracker.ts`).
 */

export interface LoadedImpostor {
  readonly data: ImpostorData;
  readonly albedo: Texture;
  readonly normal: Texture;
  /** The emitted light's atlas (sRGB), when the impostor has one. */
  readonly emissive?: Texture;
}

const loadsByApp = new WeakMap<AppBase, Map<string, Promise<LoadedImpostor | undefined>>>();

function loadTexture(app: AppBase, url: string, srgb: boolean): Promise<Texture | undefined> {
  return new Promise((resolve) => {
    const asset = new Asset(url, 'texture', { url }, { srgb, mipmaps: true });
    asset.once('load', () => {
      const texture: unknown = asset.resource;
      if (!(texture instanceof Texture)) {
        resolve(undefined);
        return;
      }
      texture.addressU = ADDRESS_CLAMP_TO_EDGE;
      texture.addressV = ADDRESS_CLAMP_TO_EDGE;
      texture.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
      texture.magFilter = FILTER_LINEAR;
      resolve(texture);
    });
    asset.once('error', (error: unknown) => {
      if (import.meta.env.DEV)
        console.warn(`The impostor atlas ${url} could not be loaded.`, error);
      resolve(undefined);
    });
    app.assets.add(asset);
    app.assets.load(asset);
  });
}

async function fetchImpostor(app: AppBase, slot: string, url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The impostor ${url} answered ${response.status}.`);
  const data = parseImpostorData(await response.json(), slot);
  const folder = url.slice(0, url.lastIndexOf('/') + 1);
  const files = [
    { url: `${folder}${data.albedo}`, srgb: true },
    { url: `${folder}${data.normal}`, srgb: false },
  ];
  if (data.emissive !== undefined) files.push({ url: `${folder}${data.emissive}`, srgb: true });
  const textures = files.map(({ url: file, srgb }) => {
    const pending = loadTexture(app, file, srgb);
    loadTrackerOf(app).track(file, pending, (texture) => texture === undefined);
    return pending;
  });
  const [albedo, normal, emissive] = await Promise.all(textures);
  if (albedo === undefined || normal === undefined) return undefined;
  // Without its light the picture still draws: only the night windows stay dark.
  return emissive === undefined ? { data, albedo, normal } : { data, albedo, normal, emissive };
}

/** Loads the impostor of a slot once per application; undefined when it has none or failed. */
export function loadImpostor(app: AppBase, id: ModelSlotId): Promise<LoadedImpostor | undefined> {
  const slot = impostorSlotOf(id);
  if (slot?.available !== true) return Promise.resolve(undefined);
  let loads = loadsByApp.get(app);
  if (loads === undefined) {
    loads = new Map();
    loadsByApp.set(app, loads);
  }
  let pending = loads.get(slot.id);
  if (pending === undefined) {
    const url = assetUrl(slot.path);
    pending = fetchImpostor(app, slot.id, url).catch((error: unknown) => {
      if (import.meta.env.DEV) console.warn(`The impostor ${url} could not be loaded.`, error);
      return undefined;
    });
    loadTrackerOf(app).track(url, pending, (loaded) => loaded === undefined);
    loads.set(slot.id, pending);
  }
  return pending;
}

/**
 * The impostor of a slot, or undefined when the slot has none (or it failed). Suspends while it
 * loads, like `useSlotModel`. Must render inside an `EngineCanvas`.
 */
export function useImpostor(id: ModelSlotId): LoadedImpostor | undefined {
  const { app } = useEngine();
  const slot = impostorSlotOf(id);
  return slot?.available === true ? use(loadImpostor(app, id)) : undefined;
}
