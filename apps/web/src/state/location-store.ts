import type { LocationId, SectionPoint, SpanClearance } from '@deeppull/game-data';
import { create } from 'zustand';

import { BRIDGE_CREEK, lakeLocation, type LocationSlug } from '../assets/manifest.ts';
import type {
  FishingStance,
  LocationData,
  LocationFrame,
} from '../systems/locations/location-data.ts';
import type { Place } from '../systems/world-layout.ts';

/**
 * The fishing locations whose ground is in the scene now (ADR 0008): what the on foot rig, the
 * fishing spots, and the region seams need to know about each one. A location enters when its
 * ground and colliders are mounted and leaves when they are removed, so the region keeps its own
 * terrain, shore, and placeholders wherever a location is missing or failed to load. Public
 * scenery only: nothing here knows about the lakebed.
 *
 * Frame loops read it with `getState()`; components subscribe to `loaded` (it changes rarely).
 */
export interface MountedLocation {
  readonly data: LocationData;
  readonly frame: LocationFrame;
  /** Where the angler stands to cast, at a lake. */
  readonly stance: FishingStance | undefined;
  /** Where the player walks up to the stance: the stance itself unless it is a high deck. */
  readonly approach: Place | undefined;
  /** Handles of the location's fixed colliders: its ground and its structures. */
  readonly colliders: ReadonlySet<number>;
}

interface LocationState {
  readonly loaded: Partial<Readonly<Record<LocationSlug, MountedLocation>>>;
  /**
   * The locations the camera came near in this visit (`systems/locations/location-streaming.ts`):
   * they load once and stay, shown or hidden by distance.
   */
  readonly requested: Partial<Readonly<Record<LocationSlug, true>>>;
  /** Asks for a location to load; a location asked for once stays asked for. */
  readonly request: (slug: LocationSlug) => void;
  readonly mount: (slug: LocationSlug, location: MountedLocation) => void;
  /** Removes a location, if `location` is still the one mounted under its slug. */
  readonly unmount: (slug: LocationSlug, location: MountedLocation) => void;
}

export const useLocationStore = create<LocationState>()((set, get) => ({
  loaded: {},
  requested: {},
  request(slug) {
    const { requested } = get();
    if (requested[slug] === true) return;
    set({ requested: { ...requested, [slug]: true } });
  },
  mount(slug, location) {
    set({ loaded: { ...get().loaded, [slug]: location } });
  },
  unmount(slug, location) {
    const { loaded } = get();
    if (loaded[slug] !== location) return;
    set({
      loaded: Object.fromEntries(Object.entries(loaded).filter(([key]) => key !== slug)),
    });
  },
}));

/** The mounted location of an area of the world: a lake's location, none for Town. */
export function mountedLocationOf(area: LocationId | 'road'): MountedLocation | undefined {
  if (area === 'road' || area === 0) return undefined;
  return useLocationStore.getState().loaded[lakeLocation(area)];
}

/**
 * The road over Bridge Creek: the location's frame, the profile measured along its road, and the
 * roadway through its bridge (clear width and height over the deck).
 */
export interface BridgeDeck {
  readonly frame: LocationFrame;
  readonly profile: readonly SectionPoint[];
  readonly clearance: SpanClearance;
}

/** The deck of the Bridge Creek mounted now: wheels ask every frame, and nothing is allocated. */
let deckCache:
  { readonly location: MountedLocation; readonly deck: BridgeDeck | undefined } | undefined;

/**
 * The road over Bridge Creek while its ground and bridge are in the scene, else undefined: the
 * placeholder bridge then lies level with the road.
 */
export function bridgeCreekDeck(): BridgeDeck | undefined {
  const creek = useLocationStore.getState().loaded[BRIDGE_CREEK];
  if (creek === undefined) return undefined;
  if (deckCache?.location !== creek) {
    const span = creek.data.span;
    deckCache = {
      location: creek,
      deck:
        span === null
          ? undefined
          : { frame: creek.frame, profile: span.profile, clearance: span.clearance },
    };
  }
  return deckCache.deck;
}
