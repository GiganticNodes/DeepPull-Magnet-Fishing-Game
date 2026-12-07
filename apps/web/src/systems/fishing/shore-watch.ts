import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { create } from 'zustand';

import { lakeLocation } from '../../assets/manifest.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { hotKept, takeOverShared, watchShared, type SharedTimer } from '../../lib/hot-keep.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { canWalkUp } from '../interaction/use-interaction.ts';
import { playerWater } from '../player/water-state.ts';
import {
  shoreReachAt,
  shoreSpotAt,
  type ShoreHold,
  type ShoreReach,
  type ShoreSpot,
} from './shore-spot.ts';

/**
 * Watches whether the player on foot stands at a lake's shore (`shore-spot.ts`), so the fish
 * prompt can show there (bug 87), with the reason when no cast can go from there (bug 138). It
 * looks a few times a second, not every frame, and the store changes only when the lake, the
 * kind of spot, or the reason changes; the stance is read again at the press. The store and the
 * timer outlive a hot update of the development server (`lib/hot-keep.ts`): a second copy left
 * the prompt reading a store nobody wrote to.
 */

/** How often the shore is looked at, in milliseconds. */
const LOOK_MS = 150;

/** The fishable shore the player stands at, as the prompt needs it. */
export interface ShoreFocus {
  readonly lakeId: LakeId;
  /** True at the location's own fishing spot, where a click starts fishing too. */
  readonly atSpot: boolean;
  /** Why no cast can go from where the player stands, undefined where one can. */
  readonly hold?: ShoreHold | undefined;
}

/** True when two holds read the same on the prompt. */
function sameHold(a: ShoreHold | undefined, b: ShoreHold | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind === 'far' && b.kind === 'far') return a.meters === b.meters && a.side === b.side;
  return a.kind === b.kind;
}

/** The focus of the prompt for what the shore offers. */
export function shoreFocusOf(reach: ShoreReach | undefined): ShoreFocus | undefined {
  if (reach === undefined) return undefined;
  if (reach.kind === 'cast') return { lakeId: reach.spot.lakeId, atSpot: reach.spot.atSpot };
  return { lakeId: reach.lakeId, atSpot: false, hold: reach.hold };
}

interface ShoreState {
  /** The shore the player stands at now, undefined anywhere else. */
  readonly focus: ShoreFocus | undefined;
  /** The fish prompt of each lake, as the fishing director words its offer (`spotLabel`). */
  readonly labels: Partial<Readonly<Record<LakeId, string | undefined>>>;
  /**
   * The lakes whose prompt only counts down (`spotWaits`): the chain's minimum travel time of a
   * trip started at that shore runs. The prompt shows dimmed there.
   */
  readonly waiting: Partial<Readonly<Record<LakeId, boolean>>>;
  /** When a press at a waiting prompt last nudged it (`performance.now()`), if ever. */
  readonly nudgedAt: number | undefined;
  readonly setFocus: (focus: ShoreFocus | undefined) => void;
  readonly setLabel: (lakeId: LakeId, label: string | undefined, waiting?: boolean) => void;
  /** A press came too early: the prompt gives a small nudge instead of a banner. */
  readonly nudge: (at: number) => void;
  /** The nudge made at `at` has played out. */
  readonly endNudge: (at: number) => void;
}

/** How long the nudge of a waiting fish prompt lasts, in milliseconds. */
export const NUDGE_MS = 420;

export const useShoreStore = hotKept(import.meta.hot, 'shoreStore', () =>
  create<ShoreState>()((set, get) => ({
    focus: undefined,
    labels: {},
    waiting: {},
    nudgedAt: undefined,
    setFocus(focus) {
      const before = get().focus;
      if (
        before?.lakeId === focus?.lakeId &&
        before?.atSpot === focus?.atSpot &&
        sameHold(before?.hold, focus?.hold)
      ) {
        return;
      }
      set({ focus });
    },
    setLabel(lakeId, label, waiting = false) {
      const state = get();
      if (state.labels[lakeId] === label && (state.waiting[lakeId] ?? false) === waiting) return;
      set({
        labels: { ...state.labels, [lakeId]: label },
        waiting: { ...state.waiting, [lakeId]: waiting },
      });
    },
    nudge(at) {
      set({ nudgedAt: at });
    },
    endNudge(at) {
      if (get().nudgedAt === at) set({ nudgedAt: undefined });
    },
  })),
);

/** The prompt of a lake's shore before the director words it. */
export const FISH_LABEL = 'Fish';

/** The fishable shore the player stands at now, with the stance to cast from. */
export function shoreSpotNow(): ShoreSpot | undefined {
  if (!playerState.onFoot || !canWalkUp()) return undefined;
  const dry = playerWater.mode === 'dry' || playerWater.mode === 'shallow';
  if (!dry) return undefined;
  const { loaded } = useLocationStore.getState();
  for (const lakeId of LAKE_IDS) {
    const mounted = loaded[lakeLocation(lakeId)];
    if (mounted === undefined) continue;
    const spot = shoreSpotAt(lakeId, mounted, playerState, dry);
    if (spot !== undefined) return spot;
  }
  return undefined;
}

/**
 * What the shore offers where the player stands now: a cast, the reason none can go, or
 * undefined away from every lake's shore (and while driving, fishing, or at a counter).
 */
export function shoreReachNow(): ShoreReach | undefined {
  if (!playerState.onFoot || !canWalkUp()) return undefined;
  const { loaded } = useLocationStore.getState();
  let held: ShoreReach | undefined;
  for (const lakeId of LAKE_IDS) {
    const mounted = loaded[lakeLocation(lakeId)];
    if (mounted === undefined) continue;
    const reach = shoreReachAt(lakeId, mounted, playerState, playerWater.mode);
    if (reach?.kind === 'cast') return reach;
    held ??= reach;
  }
  return held;
}

/** Looks at the shore once and keeps the focus of the prompt up to date. */
function look(): void {
  useShoreStore.getState().setFocus(shoreFocusOf(shoreReachNow()));
}

/** The timer of the watch, shared by every watcher and kept over a hot update. */
const timer = hotKept<SharedTimer>(import.meta.hot, 'shoreTimer', () => ({
  users: 0,
  handle: undefined,
}));
// A hot update of this module (or of a module it reads) runs this again: the new code takes the
// timer over, so the prompt keeps following the player with the code on disk.
takeOverShared(timer, look, LOOK_MS);

/**
 * Keeps `useShoreStore.focus` up to date while mounted.
 *
 * @returns A function that stops it.
 */
export function watchShore(): () => void {
  return watchShared(timer, look, LOOK_MS, () => {
    useShoreStore.getState().setFocus(undefined);
  });
}
