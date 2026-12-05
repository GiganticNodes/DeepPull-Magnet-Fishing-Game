import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { lakeLocation, type LocationSlug } from '../../assets/manifest.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { forwardOf, lakeSite, terrainHeight } from '../world-layout.ts';
import {
  channelGroundAt,
  channelWaterAt,
  channelWaters,
  type ChannelWater,
} from './channel-water.ts';
import { insideDisc, insideOutline, locationDisc, worldToFrame } from './location-data.ts';

/**
 * The water surface at a point of the world, wherever the scene draws water: the water of a
 * mounted location (its outline and level, from its layout), a channel of the region (the creek
 * and the City River beyond its area, `channel-water.ts`), or the placeholder water of a lake
 * whose location is not in the scene (the region's terrain dips under its level there). The on
 * foot rig wades and swims by it, the vehicles slow and stall in it, the splashes and ripples sit
 * on it. Pure over the mounted locations it is given; presentation only, never the lakebed's
 * contents.
 */

export type WaterKind = 'location' | 'channel' | 'lake';

export interface WaterSurface {
  readonly kind: WaterKind;
  /** Height of the water surface, in meters. */
  readonly level: number;
  /**
   * Height of the bed under the point where the region knows it (a channel, the placeholder
   * lake); undefined at a location, whose bed is its ground collider (the caller casts a ray).
   */
  readonly bed: number | undefined;
  /** The location whose water this is. */
  readonly location: MountedLocation | undefined;
}

type Loaded = Partial<Readonly<Record<LocationSlug, MountedLocation>>>;

let channelCache: { readonly loaded: Loaded; readonly waters: readonly ChannelWater[] } | undefined;

function channelsOf(loaded: Loaded): readonly ChannelWater[] {
  if (channelCache?.loaded !== loaded) channelCache = { loaded, waters: channelWaters(loaded) };
  return channelCache.waters;
}

/** The water of a mounted location at a point inside its disc, else undefined. */
function locationWater(location: MountedLocation, x: number, z: number): WaterSurface | undefined {
  if (!insideDisc(locationDisc(location.frame), x, z)) return undefined;
  const { across, toward } = worldToFrame(location.frame, x, z);
  if (!insideOutline(location.data.water.outline, across, toward)) return undefined;
  return { kind: 'location', level: location.data.water.level, bed: undefined, location };
}

/**
 * The placeholder water of a lake whose location is not mounted floats this far over the lake's
 * `waterLevel`, clear of the terrain's bank where it meets the square.
 */
export const PLACEHOLDER_WATER_LIFT = 0.02;

/**
 * The height of a lake's placeholder water: the one source of it, `LakeArea.tsx` draws the square
 * there and the player wades and swims by it.
 */
export function placeholderWaterLevel(lakeId: LakeId): number {
  return lakeSite(lakeId).waterLevel + PLACEHOLDER_WATER_LIFT;
}

/** The placeholder water of a lake whose location is not mounted, where its terrain dips under. */
function placeholderLake(loaded: Loaded, x: number, z: number): WaterSurface | undefined {
  for (const lakeId of LAKE_IDS) {
    if (loaded[lakeLocation(lakeId)] !== undefined) continue;
    const site = lakeSite(lakeId);
    const forward = forwardOf(site.heading);
    const dx = x - site.center.x;
    const dz = z - site.center.z;
    const half = site.size / 2;
    if (Math.abs(dx * forward.x + dz * forward.z) > half) continue;
    if (Math.abs(-dx * forward.z + dz * forward.x) > half) continue;
    const bed = terrainHeight(x, z);
    const level = placeholderWaterLevel(lakeId);
    if (bed < level) return { kind: 'lake', level, bed, location: undefined };
  }
  return undefined;
}

/** The water at `(x, z)`, or undefined over dry land (see the module comment). */
export function waterSurfaceAt(loaded: Loaded, x: number, z: number): WaterSurface | undefined {
  for (const location of Object.values(loaded)) {
    const water = locationWater(location, x, z);
    if (water !== undefined) return water;
    // Inside a location's disc its own ground and water stand for everything else.
    if (insideDisc(locationDisc(location.frame), x, z)) return undefined;
  }
  for (const channel of channelsOf(loaded)) {
    const point = channelWaterAt(channel, x, z);
    if (point !== undefined) {
      return { kind: 'channel', level: point.level, bed: point.bed, location: undefined };
    }
  }
  return placeholderLake(loaded, x, z);
}

/**
 * The ground of a channel at `(x, z)` (its bed and banks, `channelGroundAt`), where the region's
 * flat heightfield is not the ground; undefined away from the channels.
 */
export function channelGround(loaded: Loaded, x: number, z: number): number | undefined {
  for (const channel of channelsOf(loaded)) {
    const ground = channelGroundAt(channel, x, z);
    if (ground !== undefined) return ground;
  }
  return undefined;
}
