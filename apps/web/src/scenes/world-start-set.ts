import type { LocationId, ToolClass } from '@deeppull/game-data';

import {
  BRIDGE_CREEK,
  lakeLocation,
  locationAvailable,
  modelSlotOf,
  type LocationSlug,
  type ModelSlotId,
} from '../assets/manifest.ts';
import { CHARACTER_SLOTS } from '../entities/characters/roster.ts';
import { VEHICLE_SPECS } from '../systems/driving/vehicle-specs.ts';
import { LOT_MODELS } from '../systems/placement/roadside-lots.ts';
import { wornWearables } from '../systems/player/wearables.ts';
import { bridgeOf } from '../systems/world-layout.ts';
import { TOWN_BUILDINGS, stationModelHasPumps } from './town/town-layout.ts';

/**
 * The models a world needs for its first whole frame (the loading screen waits for them, ADR
 * 0003 and 0010): the player and what the player wears, the player's vehicle, Town (its
 * buildings, the merchant's counter and scale, the pumps, the benches, the street lamps, the
 * people), the scattered trees, bushes, and rocks, the road signs, and the models of the
 * roadside lots. They all load at once, in parallel with the physics engine, instead of one
 * after another as the scene mounts. Anything else the scene asks for in its first frames is
 * waited for too (`assets/load-tracker.ts`); this list only starts the downloads early and makes
 * the progress bar honest from the start. Slots without a shipped file are left out. Pure.
 */

export interface StartView {
  /** Where the player is: Town, a lake, or on the road. */
  readonly area: LocationId | 'road';
  readonly vehicleClass: ToolClass;
  /** The public equipped cosmetics word of the profile. */
  readonly cosmeticsEquipped: bigint;
  /** The trip under way, if any. */
  readonly trip?: { readonly from: LocationId; readonly to: LocationId } | undefined;
}

/** The scattered kinds of the region (`scenes/world/Terrain.tsx`). */
const SCATTER_SLOTS: readonly ModelSlotId[] = [
  'tree-broadleaf',
  'tree-conifer',
  'tree-palm',
  'bush',
  'rock-small',
  'rock-large',
];

/** Models of Town besides its buildings and people. */
const TOWN_PROPS: readonly ModelSlotId[] = [
  'merchant-counter',
  'counter-scale',
  'bench',
  'lamp-post',
];

const ROAD_SIGNS: readonly ModelSlotId[] = ['sign-weight-limit', 'sign-narrow-road'];

export function worldStartSet(view: StartView): ModelSlotId[] {
  const ids: ModelSlotId[] = [
    'player',
    ...wornWearables(view.cosmeticsEquipped).map((wearable) => wearable.modelId),
    VEHICLE_SPECS[view.vehicleClass].slot,
    ...TOWN_BUILDINGS.map((building) => building.id),
    ...(stationModelHasPumps() ? [] : (['fuel-pump'] as const)),
    ...TOWN_PROPS,
    ...Object.values(CHARACTER_SLOTS),
    ...SCATTER_SLOTS,
    ...ROAD_SIGNS,
    ...LOT_MODELS,
  ];
  return [...new Set(ids)].filter((id) => modelSlotOf(id).available);
}

function lakeSlugOf(id: LocationId): LocationSlug | undefined {
  return id === 0 ? undefined : lakeLocation(id);
}

/**
 * The fishing locations to load now, before the camera comes near (`LocationScene` streams
 * them in by distance): the lake the player stands at, and on a trip its destination and the
 * Bridge Creek when the road crosses it. Asked for this early, a location is in the scene when
 * the vehicle arrives, so its ground never pops in or shows the region's stand-in.
 */
export function locationsToPrefetch(view: StartView): LocationSlug[] {
  const slugs: LocationSlug[] = [];
  if (view.area !== 'road') {
    const here = lakeSlugOf(view.area);
    if (here !== undefined) slugs.push(here);
  }
  const { trip } = view;
  if (trip !== undefined) {
    for (const end of [trip.to, trip.from]) {
      if (end === 0) continue;
      if (end === trip.to) {
        const there = lakeSlugOf(end);
        if (there !== undefined) slugs.push(there);
      }
      if (bridgeOf(end) !== undefined) slugs.push(BRIDGE_CREEK);
    }
  }
  return [...new Set(slugs)].filter(locationAvailable);
}
