import {
  ADDRESS_REPEAT,
  Asset,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  Texture,
  type AppBase,
} from 'playcanvas';

import generated from './ground-textures.generated.json' with { type: 'json' };
import { loadTrackerOf } from './load-tracker.ts';
import { assetUrl } from './manifest.ts';

/**
 * The tiling texture sets of the terrain splat (ADR 0007 point 8), encoded by the asset
 * pipeline (`pnpm --filter @deeppull/asset-pipeline ground`) from CC0 ambientCG scans into
 * `public/assets/ground/` and listed in `ground-textures.generated.json`: per layer an sRGB
 * albedo with the roughness in alpha and a linear normal map, both tiling with mipmaps. Loaded
 * once per application; the loading screen counts them. A failed file resolves to undefined and
 * the terrain keeps its untextured look for that layer.
 */

export type GroundLayer = 'grass' | 'soil' | 'rock';

export const GROUND_LAYERS: readonly GroundLayer[] = ['grass', 'soil', 'rock'];

export interface GroundLayerInfo {
  readonly layer: GroundLayer;
  /** Meters of ground one repeat of the textures covers. */
  readonly tileMeters: number;
  /** The mean linear color of the albedo: the splat divides by it. */
  readonly mean: readonly [number, number, number];
  readonly albedo: string;
  readonly normal: string;
}

function isLayer(value: unknown): value is GroundLayer {
  return (GROUND_LAYERS as readonly unknown[]).includes(value);
}

/** The layers of the generated list, checked. Throws on a list the game cannot read. */
export function parseGroundTextures(data: unknown): ReadonlyMap<GroundLayer, GroundLayerInfo> {
  const layers = new Map<GroundLayer, GroundLayerInfo>();
  const list = (data as { layers?: unknown } | null)?.layers;
  if (!Array.isArray(list)) throw new TypeError('The ground texture list has no layers.');
  for (const entry of list as unknown[]) {
    const item = entry as Partial<Record<keyof GroundLayerInfo, unknown>>;
    const mean = item.mean;
    if (
      !isLayer(item.layer) ||
      typeof item.tileMeters !== 'number' ||
      !(item.tileMeters > 0) ||
      !Array.isArray(mean) ||
      mean.length !== 3 ||
      !mean.every((value) => typeof value === 'number' && value > 0 && value <= 1) ||
      typeof item.albedo !== 'string' ||
      typeof item.normal !== 'string'
    ) {
      throw new TypeError(`The ground texture entry ${JSON.stringify(entry)} is not valid.`);
    }
    layers.set(item.layer, {
      layer: item.layer,
      tileMeters: item.tileMeters,
      mean: [mean[0] as number, mean[1] as number, mean[2] as number],
      albedo: item.albedo,
      normal: item.normal,
    });
  }
  return layers;
}

/** The layers the pipeline wrote. */
export const GROUND_TEXTURES = parseGroundTextures(generated);

export interface LoadedGroundLayer {
  readonly info: GroundLayerInfo;
  readonly albedo: Texture;
  readonly normal: Texture;
}

/** Anisotropic filtering of the ground textures: the ground is seen at grazing angles. */
const ANISOTROPY = 8;

function loadTexture(app: AppBase, url: string, srgb: boolean): Promise<Texture | undefined> {
  return new Promise((resolve) => {
    const asset = new Asset(url, 'texture', { url }, { srgb, mipmaps: true });
    asset.once('load', () => {
      const texture: unknown = asset.resource;
      if (!(texture instanceof Texture)) {
        resolve(undefined);
        return;
      }
      texture.addressU = ADDRESS_REPEAT;
      texture.addressV = ADDRESS_REPEAT;
      texture.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
      texture.magFilter = FILTER_LINEAR;
      texture.anisotropy = Math.min(ANISOTROPY, app.graphicsDevice.maxAnisotropy);
      resolve(texture);
    });
    asset.once('error', (error: unknown) => {
      if (import.meta.env.DEV)
        console.warn(`The ground texture ${url} could not be loaded.`, error);
      resolve(undefined);
    });
    app.assets.add(asset);
    app.assets.load(asset);
  });
}

const loads = new WeakMap<AppBase, Promise<ReadonlyMap<GroundLayer, LoadedGroundLayer>>>();

/** Loads every ground layer once per application: the layers that loaded, by name. */
export function loadGroundTextures(
  app: AppBase,
): Promise<ReadonlyMap<GroundLayer, LoadedGroundLayer>> {
  let pending = loads.get(app);
  if (pending === undefined) {
    const tracker = loadTrackerOf(app);
    pending = Promise.all(
      [...GROUND_TEXTURES.values()].map(async (info) => {
        const files = [
          { url: assetUrl(`assets/ground/${info.albedo}`), srgb: true },
          { url: assetUrl(`assets/ground/${info.normal}`), srgb: false },
        ].map(({ url, srgb }) => {
          const texture = loadTexture(app, url, srgb);
          tracker.track(url, texture, (loaded) => loaded === undefined);
          return texture;
        });
        const [albedo, normal] = await Promise.all(files);
        return albedo === undefined || normal === undefined
          ? undefined
          : ({ info, albedo, normal } satisfies LoadedGroundLayer);
      }),
    ).then((layers) => {
      const loaded = new Map<GroundLayer, LoadedGroundLayer>();
      for (const layer of layers) if (layer !== undefined) loaded.set(layer.info.layer, layer);
      return loaded;
    });
    loads.set(app, pending);
  }
  return pending;
}
