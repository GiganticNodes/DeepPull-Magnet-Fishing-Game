import type { LakeId, ToolClass } from '@deeppull/game-data';
import { create } from 'zustand';

import type { TransactionFailure } from '../../chain/transaction-machine.ts';
import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';
import type { FishingStance } from '../locations/location-data.ts';
import type { Place } from '../world-layout.ts';
import type { Aim } from './aim.ts';
import { castStage, type CastProgress } from './rig-stage.ts';
import type { ThrowBlocker } from './throw-check.ts';

/**
 * Fishing in the world (PRD 13.2 "Fishing mode"): whether the player fishes and where, the magnet
 * chosen, the cell the marker is on and why a throw there cannot go, the cast under way, and the
 * public and private marks the water shows near the aim. The director (`FishingDirector`, the
 * chain side) and the rig (`FishingRig`, the world side) meet here.
 *
 * Memory only. The decrypted result of the player's own cast and the private knowledge are kept
 * here while the player fishes, like every decrypted value: never written to storage or a log.
 */

/** A cast as the rig and the HUD follow it. */
export interface FishingCast extends CastProgress {
  readonly lakeId: LakeId;
  readonly cell: number;
  /** Where the magnet lands on the water. */
  readonly landing: Place;
  /** Why the transaction failed, once it did. */
  readonly failure: TransactionFailure | undefined;
}

/** A throw the player let go, waiting for the director to check and send it. */
export interface ThrowRequest {
  readonly aim: Aim;
  readonly cell: number | undefined;
  readonly landing: Place;
  /** Milliseconds (`performance.now()`). */
  readonly at: number;
}

/** What the water shows near the aim. */
export interface FishingOverlay {
  /** When each cell was last cast, by anyone who shares its lakebed (chain seconds). */
  readonly cooldowns: ReadonlyMap<number, number>;
  /** What the player privately knows, by cell. */
  readonly knowledge: ReadonlyMap<number, CellKnowledge>;
  /** Cells other anglers cast in just now at the shared lake (public events). */
  readonly ripples: readonly number[];
  /** The cells a scan around the aimed cell would read, while the detector is pointed at. */
  readonly scanWindow: readonly number[];
  /** The cable level: cells of zones it does not reach are tinted. */
  readonly cableLevel: number;
  /** The chain time the overlay was made at. */
  readonly now: number;
  /** True while some casts could not be read yet: every note may be out of date. */
  readonly behind: boolean;
  /** False while the treasure map notes could not be confirmed: they are hidden. */
  readonly treasureConsistent: boolean;
}

const EMPTY_OVERLAY: FishingOverlay = {
  cooldowns: new Map(),
  knowledge: new Map(),
  ripples: [],
  scanWindow: [],
  cableLevel: 1,
  now: 0,
  behind: false,
  treasureConsistent: true,
};

/** The magnet the angler holds. */
export interface FishingGear {
  readonly tool: ToolClass;
  /** Its level, 1 to 3. */
  readonly level: number;
}

/** A short line the HUD shows for a moment. */
export interface FishingNotice {
  readonly text: string;
  /** Milliseconds (`performance.now()`). */
  readonly at: number;
}

interface FishingState {
  /** The lake the player fishes at, undefined while not fishing. */
  readonly lakeId: LakeId | undefined;
  /** When fishing started, in milliseconds (`performance.now()`). */
  readonly enteredAt: number;
  /**
   * Where the angler stands while fishing: the shore the player fished from (`shore-spot.ts`),
   * or undefined for the location's own stance (its fishing spot).
   */
  readonly stance: FishingStance | undefined;
  /** The magnet the player chose; undefined picks the strongest usable one. */
  readonly tool: ToolClass | undefined;
  /** The magnet in use now and its level (the model the angler holds); undefined: none fits. */
  readonly gear: FishingGear | undefined;
  /** The cell under the aim marker, undefined off the grid. */
  readonly aimedCell: number | undefined;
  /** Why a throw at the marker cannot go now; the director keeps it up to date. */
  readonly blocker: ThrowBlocker | undefined;
  /** The newest cast of this visit while fishing. */
  readonly cast: FishingCast | undefined;
  readonly throwRequest: ThrowRequest | undefined;
  /** A throw that was refused, for the marker's flash and the HUD line. */
  readonly refused: { readonly blocker: ThrowBlocker; readonly at: number } | undefined;
  /** A fishing spot that was used, waiting for the director to decide what it does. */
  readonly entryRequest: LakeId | undefined;
  /** Where the player asked to fish from with `entryRequest`, undefined for the lake's stance. */
  readonly entryStance: FishingStance | undefined;
  readonly notice: FishingNotice | undefined;
  readonly overlay: FishingOverlay;
  /** True while a scan or a map use of the player runs. */
  readonly toolBusy: boolean;
  /** The last tug on a taut line, in milliseconds: the pull rhythm, visual only. */
  readonly tugAt: number;

  readonly enter: (lakeId: LakeId, now: number, stance?: FishingStance) => void;
  readonly leave: () => void;
  readonly chooseTool: (tool: ToolClass | undefined) => void;
  readonly setGear: (gear: FishingGear | undefined) => void;
  readonly setAimedCell: (cell: number | undefined) => void;
  readonly setBlocker: (blocker: ThrowBlocker | undefined) => void;
  readonly requestThrow: (request: ThrowRequest) => void;
  readonly takeThrowRequest: () => ThrowRequest | undefined;
  readonly refuse: (blocker: ThrowBlocker, at: number) => void;
  readonly setCast: (cast: FishingCast | undefined) => void;
  readonly requestEntry: (lakeId: LakeId, stance?: FishingStance) => void;
  readonly takeEntryRequest: () => LakeId | undefined;
  readonly say: (text: string, at: number) => void;
  readonly setOverlay: (overlay: FishingOverlay) => void;
  readonly setToolBusy: (busy: boolean) => void;
  readonly tug: (at: number) => void;
}

const INITIAL = {
  lakeId: undefined,
  enteredAt: 0,
  stance: undefined,
  tool: undefined,
  gear: undefined,
  aimedCell: undefined,
  blocker: undefined,
  cast: undefined,
  throwRequest: undefined,
  refused: undefined,
  entryRequest: undefined,
  entryStance: undefined,
  notice: undefined,
  overlay: EMPTY_OVERLAY,
  toolBusy: false,
  tugAt: -Infinity,
} as const;

export const useFishingStore = create<FishingState>()((set, get) => ({
  ...INITIAL,
  enter(lakeId, now, stance) {
    if (get().lakeId === lakeId) return;
    set({
      lakeId,
      enteredAt: now,
      stance,
      aimedCell: undefined,
      refused: undefined,
      notice: undefined,
    });
  },
  leave() {
    set({
      lakeId: undefined,
      stance: undefined,
      aimedCell: undefined,
      throwRequest: undefined,
      refused: undefined,
      notice: undefined,
    });
  },
  chooseTool(tool) {
    set({ tool });
  },
  setGear(gear) {
    const before = get().gear;
    if (before?.tool === gear?.tool && before?.level === gear?.level) return;
    set({ gear });
  },
  setAimedCell(aimedCell) {
    if (get().aimedCell !== aimedCell) set({ aimedCell });
  },
  setBlocker(blocker) {
    const before = get().blocker;
    if (before?.kind === blocker?.kind && JSON.stringify(before) === JSON.stringify(blocker))
      return;
    set({ blocker });
  },
  requestThrow(throwRequest) {
    set({ throwRequest });
  },
  takeThrowRequest() {
    const request = get().throwRequest;
    if (request !== undefined) set({ throwRequest: undefined });
    return request;
  },
  refuse(blocker, at) {
    set({ refused: { blocker, at } });
  },
  setCast(cast) {
    set({ cast });
  },
  requestEntry(entryRequest, entryStance) {
    set({ entryRequest, entryStance });
  },
  takeEntryRequest() {
    const request = get().entryRequest;
    if (request !== undefined) set({ entryRequest: undefined, entryStance: undefined });
    return request;
  },
  say(text, at) {
    set({ notice: { text, at } });
  },
  setOverlay(overlay) {
    set({ overlay });
  },
  setToolBusy(toolBusy) {
    if (get().toolBusy !== toolBusy) set({ toolBusy });
  },
  tug(tugAt) {
    set({ tugAt });
  },
}));

/** Drops everything, as when the wallet or the season instance changes. */
export function resetFishing(): void {
  useFishingStore.setState({ ...INITIAL });
}

/**
 * True while the player cannot walk away: a cast is still on its way or coming in (from the
 * throw to the end of its result), or a scan or a map use runs.
 */
export function fishingBusy(
  state: Pick<FishingState, 'cast' | 'toolBusy'>,
  nowMs: number,
): boolean {
  if (state.toolBusy) return true;
  const { cast } = state;
  if (cast === undefined) return false;
  if (cast.phase !== 'done' && cast.phase !== 'failed') return true;
  return castStage(cast, nowMs).stage !== 'rest';
}

/**
 * The aim of this frame, written by the rig in its frame loop and read by the HUD's power arc:
 * plain numbers on a shared object, so nothing renders per frame.
 */
export const fishingLive = {
  /** True while the rig runs: the angler and the camera face `heading`, through the cast too. */
  aiming: false,
  /** The power arc of a held throw, 0 to 1. */
  power: 0,
  charging: false,
  /** The heading of the aim: the angler and the camera face it. */
  heading: 0,
  /** Where the throw would land if let go now (the marker), and the water's height there. */
  x: 0,
  z: 0,
  y: 0,
  /** Meters from the stance to the marker, and the throw range. */
  distance: 0,
  minDistance: 0,
  maxDistance: 1,
};
