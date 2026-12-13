import {
  CAST_RESULT,
  MIN_CAST_INTERVAL_SECONDS,
  TOOL_CLASSES,
  cableLevelToReach,
  forClass,
  isCastResult,
  isLevel,
  isToolAllowed,
  lakebedEntryByCode,
  magnetCapacityGrams,
  strainBound,
  unpackOutcomeWord,
  withinCableReach,
  type CableLevel,
  type Container,
  type DirectItem,
  type Hazard,
  type LakeId,
  type StrainBound,
  type ToolClass,
} from '@deeppull/game-data';

import type { TransactionState } from '../chain/transaction-machine.ts';

/**
 * The fishing flow (PRD 8.4 and 13.3): which tools a player can use, why a cast cannot start,
 * what a decrypted cast record means, and which stage of the line animation a cast is in. The
 * rule checks mirror the public rules of `cast` for the interface only; the contract enforces
 * them.
 */

/** The action name of a cast in the transaction machine. */
export const CAST_ACTION = 'cast';

/** The public facts of a player that casting depends on. */
export interface Angler {
  readonly vehicleClass: number;
  readonly cableLevel: number;
  /** Magnet level per class, 0 when the magnet is not owned. */
  readonly magnetLevel: readonly number[];
  /** Time of the last cast, 0 before the first one. */
  readonly lastCastAt: bigint;
}

function magnetLevelOf(angler: Pick<Angler, 'magnetLevel'>, toolClass: ToolClass): number {
  return angler.magnetLevel[toolClass - 1] ?? 0;
}

/**
 * Tools the player can cast with at a lake: owned, allowed there, and carried. The hand rope
 * is always carried; a winch or crane magnet works from its own vehicle only.
 */
export function usableTools(angler: Angler, lakeId: LakeId): ToolClass[] {
  return TOOL_CLASSES.filter(
    (toolClass) =>
      magnetLevelOf(angler, toolClass) > 0 &&
      (toolClass === 1 || toolClass === angler.vehicleClass) &&
      isToolAllowed(lakeId, toolClass),
  );
}

/** Lifting capacity of an owned magnet in grams. Undefined when the player does not own it. */
export function toolCapacityGrams(
  angler: Pick<Angler, 'magnetLevel'>,
  toolClass: ToolClass,
): number | undefined {
  const level = magnetLevelOf(angler, toolClass);
  return isLevel(level) ? magnetCapacityGrams(toolClass, level) : undefined;
}

/** Why a cast at a cell cannot start right now. */
export type CastBlocker =
  /**
   * The cable does not reach the cell from the shore cell the angler casts from (ADR 0016).
   * `needed` is the lowest cable level that would reach it from there.
   */
  | { readonly kind: 'reach'; readonly needed: CableLevel | undefined }
  /** The line of the last cast is still coming in. */
  | { readonly kind: 'interval'; readonly readyAt: number };

/**
 * The first rule that stops a cast, in the order the contract checks them. A cell has no wait of
 * its own: the same cell takes the next cast once the line has settled (ADR 0015).
 *
 * @param now The current chain time in seconds.
 * @param anchor The shore cell the angler casts from: the one nearest where it stands (ADR 0016).
 */
export function castBlocker(
  angler: Angler,
  cell: number,
  toolClass: ToolClass,
  now: number,
  anchor: number,
): CastBlocker | undefined {
  const cable = isLevel(angler.cableLevel) ? angler.cableLevel : 1;
  if (!withinCableReach(anchor, cell, cable)) {
    return { kind: 'reach', needed: cableLevelToReach(anchor, cell) };
  }
  const readyAt = castReadyAt(angler.lastCastAt, toolClass);
  if (readyAt !== undefined && now < readyAt) return { kind: 'interval', readyAt };
  return undefined;
}

/**
 * When the contract takes the next cast with `toolClass`: the block time of the last cast plus
 * the minimum interval of the class (`MIN_CAST_INTERVAL_SECONDS`, ADR 0020). Undefined before the
 * first cast.
 */
export function castReadyAt(lastCastAt: bigint, toolClass: ToolClass): number | undefined {
  if (lastCastAt === 0n) return undefined;
  return Number(lastCastAt) + forClass(MIN_CAST_INTERVAL_SECONDS, toolClass);
}

/**
 * The last cast as the interval counts it: the profile's `lastCastAt`, or the block time of a
 * cast this client saw mined when the profile has not caught up with it yet (a read of a node one
 * block behind, or a refresh still on its way).
 *
 * @param mined The block time of the newest cast this client confirmed, in chain seconds.
 */
export function lastCastOf(profileLastCastAt: bigint, mined: number | undefined): bigint {
  if (mined === undefined) return profileLastCastAt;
  const seen = BigInt(Math.floor(mined));
  return seen > profileLastCastAt ? seen : profileLastCastAt;
}

export type Strain = 'almost' | 'heavy' | 'immovable';

/** A decrypted cast record in the terms of the result card (PRD 14). */
export type CastView =
  | { readonly kind: 'empty' }
  | {
      readonly kind: 'caught';
      readonly entry: DirectItem | Container;
      readonly grams: number;
      /** Sale price in coins. A container is worth nothing until it is opened. */
      readonly value: number;
    }
  | {
      readonly kind: 'hazard';
      readonly entry: Hazard;
      /** The penalty, or the bounty when the Bomb Disposal Kit defused it. */
      readonly coins: number;
      readonly defused: boolean;
    }
  | { readonly kind: 'cargoFull' }
  | { readonly kind: 'stuck'; readonly strain: Strain; readonly bound: StrainBound };

/**
 * Reads a decrypted cast record. The messages of the errors hold no decrypted value.
 *
 * @param result The decrypted result, 0 to 6, without the hooked flag (`decodeCastResult`).
 * @param outcomeWord The decrypted outcome word: zero unless something left the lakebed.
 * @param capacityGrams The magnet capacity the cast was made with (public in the record).
 * @param bombKit Whether the player owned the Bomb Disposal Kit at the cast.
 */
export function castView(
  result: number,
  outcomeWord: bigint,
  capacityGrams: number,
  bombKit: boolean,
): CastView {
  if (!isCastResult(result)) throw new RangeError('The cast result is outside 0 to 6.');
  switch (result) {
    case CAST_RESULT.empty:
      return { kind: 'empty' };
    case CAST_RESULT.cargoFull:
      return { kind: 'cargoFull' };
    case CAST_RESULT.caught: {
      const fields = unpackOutcomeWord(outcomeWord);
      const entry = lakebedEntryByCode(fields.code);
      if (entry.kind === 'hazard') throw new RangeError('A caught record holds a hazard.');
      return { kind: 'caught', entry, grams: fields.grams, value: fields.value };
    }
    case CAST_RESULT.hazard: {
      const fields = unpackOutcomeWord(outcomeWord);
      const entry = lakebedEntryByCode(fields.code);
      if (entry.kind !== 'hazard') throw new RangeError('A hazard record holds no hazard.');
      return { kind: 'hazard', entry, coins: fields.value, defused: bombKit };
    }
    case CAST_RESULT.stuckAlmost:
      return { kind: 'stuck', strain: 'almost', bound: strainBound(result, capacityGrams) };
    case CAST_RESULT.stuckHeavy:
      return { kind: 'stuck', strain: 'heavy', bound: strainBound(result, capacityGrams) };
    case CAST_RESULT.stuckImmovable:
      return { kind: 'stuck', strain: 'immovable', bound: strainBound(result, capacityGrams) };
  }
}

/** Stages of the line animation in the lake scene (PRD 13.3). */
export type LineStage =
  /** The magnet hangs at the rod. */
  | 'rest'
  /** The player winds up. */
  | 'windup'
  /** The magnet flies and sinks. */
  | 'sinking'
  /** The cable tightens. */
  | 'tension'
  /** The slow reel in. */
  | 'reeling'
  /** An item breaks the surface. */
  | 'lifted'
  /** The magnet comes up empty. */
  | 'bare'
  /** The item comes up and slips back: the cargo is full. */
  | 'dropped'
  /** The line creaks and snaps back: the object is too heavy. */
  | 'snapback'
  /** A hazard goes off. */
  | 'blast'
  /** A hazard comes up defused. */
  | 'defused';

/** The closing stage of a cast with a known result. */
export function outcomeStage(view: CastView): LineStage {
  switch (view.kind) {
    case 'empty':
      return 'bare';
    case 'caught':
      return 'lifted';
    case 'cargoFull':
      return 'dropped';
    case 'stuck':
      return 'snapback';
    case 'hazard':
      return view.defused ? 'defused' : 'blast';
  }
}

/**
 * The stage of the line for a transaction state. Only a cast moves the line, so that waiting
 * for the chain looks like fishing.
 *
 * @param view The result of the cast, once it is decrypted.
 */
export function lineStage(
  state: Pick<TransactionState, 'phase' | 'action'>,
  view: CastView | undefined,
): LineStage {
  if (state.action !== CAST_ACTION) return 'rest';
  switch (state.phase) {
    case 'preparing':
    case 'awaitingSignature':
      return 'windup';
    case 'pending':
      return 'sinking';
    case 'confirmed':
      return 'tension';
    case 'decrypting':
      return 'reeling';
    case 'done':
      return view === undefined ? 'rest' : outcomeStage(view);
    case 'idle':
    case 'failed':
      return 'rest';
  }
}

/** How hard the line strains at the end of a cast: 0 when nothing is stuck, 3 for Immovable. */
export function strainLevel(view: CastView | undefined): 0 | 1 | 2 | 3 {
  if (view?.kind !== 'stuck') return 0;
  switch (view.strain) {
    case 'almost':
      return 1;
    case 'heavy':
      return 2;
    case 'immovable':
      return 3;
  }
}
