import { CREEK_TOWARD_METERS, WATER_LEVEL } from '@deeppull/game-data';

import type { LocationSlug } from '../../assets/manifest.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  channelCorridors,
  type ChannelCorridor,
} from '../world-layout.ts';
import { taperAt, waterSpan } from './channel-mesh.ts';
import { worldToFrame, type SectionPoint } from './location-data.ts';

/**
 * The water of the channels of the region (the creek under the weight limited bridge and the
 * City River beyond its lake area) as the player and the vehicles meet it: the same cross
 * sections, water levels, and taper the channel strips are drawn with (`scenes/world/Channels.tsx`
 * builds its meshes from these numbers), so the bed a swimmer touches is the bed on screen. The
 * region's heightfield stays flat at the banks' height under a channel; only this module knows
 * where its bed and water are. Pure; presentation only.
 */

/** The placeholder creek under the placeholder bridge: a plain bed in the creek's corridor. */
export const PLACEHOLDER_CREEK: readonly SectionPoint[] = [
  [CREEK_TOWARD_METERS[0], 0],
  [-3, -0.15],
  [-1.8, -0.9],
  [1.8, -0.9],
  [3, -0.15],
  [CREEK_TOWARD_METERS[1], 0],
];
export const PLACEHOLDER_CREEK_WATER_LEVEL = -0.6;
/** The City River's water before its location tells its own level. */
export const RIVER_WATER_LEVEL = WATER_LEVEL;
/** Over this many meters before its end a channel rises to the level of its banks. */
export const CHANNEL_TAPER_METERS = 40;

/**
 * The water level of a channel: the level of its location while that is in the scene (Bridge
 * Creek for the creek, the City River for the river), else the placeholder's. The one source of
 * a channel's level: `Channels.tsx` draws the water at it and `channelWaters` swims by it.
 */
export function channelWaterLevel(
  id: ChannelCorridor['id'],
  location: MountedLocation | undefined,
): number {
  if (location !== undefined) return location.data.water.level;
  return id === 'creek' ? PLACEHOLDER_CREEK_WATER_LEVEL : RIVER_WATER_LEVEL;
}

/** One channel as it is drawn now: its corridor, its cross section per side, and its water. */
export interface ChannelWater {
  readonly corridor: ChannelCorridor;
  /** The cross section on the side of negative `across`. */
  readonly left: readonly SectionPoint[];
  /** The cross section on the side of positive `across`. */
  readonly right: readonly SectionPoint[];
  readonly level: number;
  /** The channel starts on this circle around the corridor's origin: its location covers the rest. */
  readonly innerRadius: number;
}

/** The water and the bed of a channel at a point. */
export interface ChannelWaterPoint {
  readonly level: number;
  readonly bed: number;
}

/**
 * The channels drawn now, from the mounted locations: the creek always (with the placeholder
 * bed until Bridge Creek is in the scene), the City River only while its location is in the
 * scene, as `Channels.tsx` draws them.
 */
export function channelWaters(
  loaded: Partial<Readonly<Record<LocationSlug, MountedLocation>>>,
): readonly ChannelWater[] {
  const waters: ChannelWater[] = [];
  for (const corridor of channelCorridors()) {
    if (corridor.id === 'creek') {
      const creek = loaded['bridge-creek'];
      const ends = creek?.data.creek ?? undefined;
      waters.push({
        corridor,
        left: ends?.left ?? PLACEHOLDER_CREEK,
        right: ends?.right ?? PLACEHOLDER_CREEK,
        level: channelWaterLevel('creek', creek),
        innerRadius: creek === undefined ? 0 : LAKE_AREA_RADIUS_METERS,
      });
      continue;
    }
    const river = loaded['city-river'];
    const section = river?.data.river?.crossSection;
    if (river === undefined || section === undefined) continue;
    waters.push({
      corridor,
      left: section,
      right: section,
      level: channelWaterLevel('river', river),
      innerRadius: LAKE_AREA_RADIUS_METERS,
    });
  }
  return waters;
}

/** The height of a cross section at `toward`, linear between its points; undefined outside it. */
export function sectionHeight(
  section: readonly SectionPoint[],
  toward: number,
): number | undefined {
  for (let index = 1; index < section.length; index += 1) {
    const a = section[index - 1];
    const b = section[index];
    if (a === undefined || b === undefined) continue;
    if (toward < a[0] || toward > b[0]) continue;
    const span = b[0] - a[0];
    return span <= 1e-9 ? Math.min(a[1], b[1]) : a[1] + ((b[1] - a[1]) * (toward - a[0])) / span;
  }
  return undefined;
}

/**
 * The water of a channel at `(x, z)`: its level and the bed under it, or undefined where the
 * point is not over the channel's water (outside its corridor, inside its location's disc, or
 * over a bank).
 */
export function channelWaterAt(
  channel: ChannelWater,
  x: number,
  z: number,
): ChannelWaterPoint | undefined {
  const { corridor } = channel;
  const { across, toward } = worldToFrame(corridor, x, z);
  const along = Math.abs(across);
  if (along > corridor.halfLength) return undefined;
  if (Math.hypot(across, toward) < channel.innerRadius) return undefined;
  const section = across < 0 ? channel.left : channel.right;
  const span = waterSpan(section, channel.level);
  if (span === undefined || toward < span[0] || toward > span[1]) return undefined;
  const height = sectionHeight(section, toward);
  if (height === undefined) return undefined;
  const bed = height * taperAt({ length: corridor.halfLength, taper: CHANNEL_TAPER_METERS }, along);
  return bed < channel.level ? { level: channel.level, bed } : undefined;
}

/**
 * The ground of a channel at `(x, z)` wherever its cross section reaches: the bed under the
 * water and the banks up to the region's ground, tapered like the drawn strip. Undefined outside
 * the corridor, inside its location's disc, or past the ends of the cross section. The walk
 * stands on this instead of the region's flat heightfield there.
 */
export function channelGroundAt(channel: ChannelWater, x: number, z: number): number | undefined {
  const { corridor } = channel;
  const { across, toward } = worldToFrame(corridor, x, z);
  const along = Math.abs(across);
  if (along > corridor.halfLength) return undefined;
  if (Math.hypot(across, toward) < channel.innerRadius) return undefined;
  const height = sectionHeight(across < 0 ? channel.left : channel.right, toward);
  if (height === undefined) return undefined;
  return height * taperAt({ length: corridor.halfLength, taper: CHANNEL_TAPER_METERS }, along);
}
