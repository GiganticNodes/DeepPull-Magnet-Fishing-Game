import type { LocationId } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import type { GamePanel } from '../../state/player-store.ts';
import type { WorldArea } from '../world-sync.ts';

/**
 * The music and ambience of a place (PRD 16.3). The world store says where the player is, the
 * open counter says whether the player stands inside, and the sky says whether it is night or
 * raining. Pure: nothing here reads game state beyond the public place of the player.
 */

/** Night and rain, as the living world reports them. Both are purely visual state. */
export interface OutdoorConditions {
  readonly night: boolean;
  readonly rain: boolean;
  /** Heavy rain: thunder rolls now and then (`systems/audio/weather-sounds.ts`). */
  readonly heavy?: boolean;
}

export const CLEAR_DAY: OutdoorConditions = { night: false, rain: false };

export interface SoundscapeInput {
  /** Where the world shows the player. */
  readonly area: WorldArea;
  /** Where the trip under way leads, while on the road. */
  readonly destination: LocationId | undefined;
  /** The panel the player opened. */
  readonly panel: GamePanel | undefined;
  readonly conditions: OutdoorConditions;
}

/** The places with a soundscape of their own. */
export type SoundPlace =
  'town' | 'village-pond' | 'forest-lake' | 'city-river' | 'quarry-lake' | 'interior' | 'museum';

const LOCATION_PLACES = {
  0: 'town',
  1: 'village-pond',
  2: 'forest-lake',
  3: 'city-river',
  4: 'quarry-lake',
} as const satisfies Record<LocationId, SoundPlace>;

/** Counters inside a building: the shop and the workshop share the interior loop. */
const INTERIOR_PANELS: ReadonlySet<GamePanel> = new Set(['merchant', 'workshop']);

/** The place whose soundscape plays, or `road` between places. */
export function soundPlaceOf(input: SoundscapeInput): SoundPlace | 'road' {
  if (input.area === 'road') return 'road';
  if (input.area === 0 && input.panel !== undefined) {
    if (input.panel === 'museum') return 'museum';
    if (INTERIOR_PANELS.has(input.panel)) return 'interior';
  }
  return LOCATION_PLACES[input.area];
}

/**
 * The loops of a place: its music first, then its ambience layers. On the road the music of
 * the destination fades in and the engine is the ambience. Outdoors, crickets join at night and
 * rain when it rains; inside, neither is heard.
 */
export function soundscapeOf(input: SoundscapeInput): readonly SoundSlotId[] {
  const place = soundPlaceOf(input);
  const outdoors = place !== 'interior' && place !== 'museum';
  const loops: SoundSlotId[] = [];
  if (place === 'road') {
    loops.push(`music-${LOCATION_PLACES[input.destination ?? 0]}`);
  } else {
    loops.push(`music-${place}`, `ambience-${place}`);
  }
  if (outdoors && input.conditions.night) loops.push('ambience-night');
  if (outdoors && input.conditions.rain) loops.push('ambience-rain');
  return loops;
}
