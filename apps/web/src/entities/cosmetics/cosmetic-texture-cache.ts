import {
  ADDRESS_REPEAT,
  Asset,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  Texture,
  type AppBase,
} from 'playcanvas';

import { assetUrl } from '../../assets/manifest.ts';

/**
 * The cosmetic texture sets in memory (PRD 8.18): loaded the first time a drawn model wears one,
 * shared by every model that wears it, and freed when the last one takes it off. Only equipped
 * sets ever load: a painted vehicle set is about 4 MB on the GPU, a magnet skin about 1 MB.
 */

/** Anisotropic filtering of the sets: painted panels are often seen at a slant. */
const ANISOTROPY = 4;

interface Entry {
  readonly asset: Asset;
  readonly texture: Promise<Texture | undefined>;
  users: number;
}

/** The loaded textures of each application, by path and color space. */
const entriesByApp = new WeakMap<AppBase, Map<string, Entry>>();

function entriesOf(app: AppBase): Map<string, Entry> {
  let entries = entriesByApp.get(app);
  if (entries === undefined) {
    entries = new Map();
    entriesByApp.set(app, entries);
  }
  return entries;
}

function keyOf(path: string, srgb: boolean): string {
  return `${path}|${srgb ? 'srgb' : 'linear'}`;
}

function load(app: AppBase, path: string, srgb: boolean): Entry {
  const url = assetUrl(`assets/${path}`);
  const asset = new Asset(url, 'texture', { url }, { srgb, mipmaps: true });
  const texture = new Promise<Texture | undefined>((resolve) => {
    asset.once('load', () => {
      const resource: unknown = asset.resource;
      if (!(resource instanceof Texture)) {
        resolve(undefined);
        return;
      }
      resource.addressU = ADDRESS_REPEAT;
      resource.addressV = ADDRESS_REPEAT;
      resource.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
      resource.magFilter = FILTER_LINEAR;
      resource.anisotropy = Math.min(ANISOTROPY, app.graphicsDevice.maxAnisotropy);
      resolve(resource);
    });
    asset.once('error', (error: unknown) => {
      if (import.meta.env.DEV)
        console.warn(`The cosmetic texture ${url} could not be loaded.`, error);
      resolve(undefined);
    });
  });
  app.assets.add(asset);
  app.assets.load(asset);
  return { asset, texture, users: 0 };
}

/** One texture of a set below `/assets/`, loaded once and counted per user. */
export function acquireTexture(
  app: AppBase,
  path: string,
  srgb: boolean,
): Promise<Texture | undefined> {
  const entries = entriesOf(app);
  const key = keyOf(path, srgb);
  let entry = entries.get(key);
  if (entry === undefined) {
    entry = load(app, path, srgb);
    entries.set(key, entry);
  }
  entry.users += 1;
  return entry.texture;
}

/** Gives a texture back; the last user frees it. */
export function releaseTexture(app: AppBase, path: string, srgb: boolean): void {
  const entries = entriesOf(app);
  const key = keyOf(path, srgb);
  const entry = entries.get(key);
  if (entry === undefined) return;
  entry.users -= 1;
  if (entry.users > 0) return;
  entries.delete(key);
  app.assets.remove(entry.asset);
  entry.asset.unload();
}

/** The maps of one set, as paths below `/assets/`. */
export interface TextureSetPaths {
  readonly albedo: string;
  readonly normal: string;
  readonly orm: string;
  readonly emissive?: string | undefined;
}

export interface LoadedTextureSet {
  readonly albedo: Texture;
  readonly normal: Texture;
  readonly orm: Texture;
  readonly emissive: Texture | undefined;
}

/**
 * A set taken for one model: `ready` resolves with its textures (undefined when a map failed),
 * `release` gives them back, before or after they arrived.
 */
export class TextureSetLease {
  readonly ready: Promise<LoadedTextureSet | undefined>;
  private readonly app: AppBase;
  private readonly maps: readonly (readonly [string, boolean])[];
  private released = false;

  constructor(app: AppBase, paths: TextureSetPaths) {
    this.app = app;
    this.maps = [
      [paths.albedo, true],
      [paths.normal, false],
      [paths.orm, false],
      ...(paths.emissive === undefined ? [] : [[paths.emissive, true] as const]),
    ];
    const loads = this.maps.map(([path, srgb]) => acquireTexture(app, path, srgb));
    this.ready = Promise.all(loads).then(([albedo, normal, orm, emissive]) =>
      albedo === undefined || normal === undefined || orm === undefined
        ? undefined
        : { albedo, normal, orm, emissive },
    );
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    for (const [path, srgb] of this.maps) releaseTexture(this.app, path, srgb);
  }
}
