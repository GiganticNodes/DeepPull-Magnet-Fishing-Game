import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { create } from 'zustand';

import { lakeLocation } from '../../assets/manifest.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { canWalkUp } from '../interaction/use-interaction.ts';
import { playerWater } from '../player/water-state.ts';
import { shoreSpotAt, type ShoreSpot } from './shore-spot.ts';

/**
 * Watches whether the player on foot stands at a fishable shore (`shore-spot.ts`), so the fish
 * prompt can show there (bug 87). It looks a few times a second, not every frame, and the store
 * changes only when the lake or the kind of spot changes; the stance is read again at the press.
 */

/** How often the shore is looked at, in milliseconds. */
const LOOK_MS = 150;

/** The fishable shore the player stands at, as the prompt needs it. */
export interface ShoreFocus {
  readonly lakeId: LakeId;
  /** True at the location's own fishing spot, where Space and a click start fishing too. */
  readonly atSpot: boolean;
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

export const useShoreStore = create<ShoreState>()((set, get) => ({
  focus: undefined,
  labels: {},
  waiting: {},
  nudgedAt: undefined,
  setFocus(focus) {
    const before = get().focus;
    if (before?.lakeId === focus?.lakeId && before?.atSpot === focus?.atSpot) return;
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
}));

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
 * Keeps `useShoreStore.focus` up to date while mounted.
 *
 * @returns A function that stops it.
 */
export function watchShore(): () => void {
  const look = (): void => {
    const spot = shoreSpotNow();
    useShoreStore
      .getState()
      .setFocus(spot === undefined ? undefined : { lakeId: spot.lakeId, atSpot: spot.atSpot });
  };
  look();
  const timer = window.setInterval(look, LOOK_MS);
  return () => {
    window.clearInterval(timer);
    useShoreStore.getState().setFocus(undefined);
  };
}
