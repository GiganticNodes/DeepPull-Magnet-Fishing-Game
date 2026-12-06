import {
  BOMB_KIT_SKU,
  CAST_RESULT,
  CONTAINERS,
  DETECTOR_SIGNAL,
  LAKE_IDS,
  TIER,
  isStuckResult,
  vehicleByClass,
  type ToolClass,
} from '@deeppull/game-data';

import { formatWeight } from '../lib/format.ts';
import type { OwnRecord, OwnScan } from '../state/record-book.ts';
import { isNightAt } from '../systems/time-of-day/clock.ts';
import { isRainingAt } from '../systems/weather/weather.ts';
import { heldItem } from './inventory.ts';
import { JOURNAL_SUBJECTS, findCounts } from './journal.ts';
import { scanWindow } from './signals.ts';
import { WILDLIFE_SPECIES } from './wildlife.ts';

/**
 * The badges of PRD 8.16, computed in the client from the player's own decrypted history and
 * public data. They are private and never sent anywhere. Night Owl and Rainmaker read the block
 * time of the player's own casts through the in game clock and the weather schedule of the
 * living world (`systems/time-of-day`, `systems/weather`), which are pure functions of the chain
 * clock: the sky the player saw while casting is the sky the badge counts. Naturalist counts the
 * species of the wildlife journal the player has seen (`knowledge/wildlife.ts`).
 */

/** Every badge in the order of PRD 8.16. */
export const BADGE_IDS = [
  'firstPull',
  'junkCollector',
  'safeCracker',
  'heavyLifter',
  'craneOperator',
  'lakeExplorer',
  'bombSquad',
  'legendHunter',
  'secondTry',
  'signalReader',
  'nightOwl',
  'rainmaker',
  'archivist',
  'naturalist',
] as const;

export type BadgeId = (typeof BADGE_IDS)[number];

/** How far a counted badge has come. The current count stops at the target. */
export interface BadgeProgress {
  readonly current: number;
  readonly target: number;
}

export interface BadgeState {
  readonly id: BadgeId;
  readonly title: string;
  /** What earns the badge, in words. */
  readonly condition: string;
  readonly earned: boolean;
  /** For a badge that counts something. */
  readonly progress?: BadgeProgress;
}

/** What the badges are computed from. */
export interface BadgeInput {
  /** The player's decrypted cast records, in id order as the record book keeps them. */
  readonly records: readonly OwnRecord[];
  /** The player's decrypted scans, in id order. */
  readonly scans: readonly OwnScan[];
  /** Magnet level per vehicle class from the public profile: 0 means the vehicle is not owned. */
  readonly magnetLevel: readonly number[];
  /** Casts per lake from the public profile. */
  readonly castsPerLake: readonly number[];
  /** Block time the Bomb Disposal Kit was bought. Undefined while the player has none. */
  readonly bombKitSince: number | undefined;
  /** How many species of the wildlife journal the player has seen. */
  readonly wildlifeSeen: number;
}

/** Junk items to catch for Junk Collector. */
export const JUNK_COLLECTOR_TARGET = 50;
/** Safes to open for Safe Cracker. */
export const SAFE_CRACKER_TARGET = 10;
/** The weight of a catch that earns Heavy Lifter. */
export const HEAVY_LIFTER_GRAMS = 900_000;
/** Hazards to defuse for Bomb Squad. */
export const BOMB_SQUAD_TARGET = 5;
/** Catches at cells read as Valuable for Signal Reader. */
export const SIGNAL_READER_TARGET = 10;

/** The vehicle class of the crane truck. */
const CRANE_CLASS = 4 satisfies ToolClass;

/** The containers that count as safes: the ones with "Safe" in their name. */
const SAFE_CODES: ReadonlySet<number> = new Set(
  CONTAINERS.filter((container) => container.name.includes('Safe')).map(
    (container) => container.code,
  ),
);

const TEXT: Readonly<Record<BadgeId, { readonly title: string; readonly condition: string }>> = {
  firstPull: { title: 'First Pull', condition: 'Catch your first item.' },
  junkCollector: {
    title: 'Junk Collector',
    condition: `Catch ${JUNK_COLLECTOR_TARGET} Junk items.`,
  },
  safeCracker: { title: 'Safe Cracker', condition: `Open ${SAFE_CRACKER_TARGET} safes.` },
  heavyLifter: {
    title: 'Heavy Lifter',
    condition: `Lift an item of ${formatWeight(HEAVY_LIFTER_GRAMS)} or more.`,
  },
  craneOperator: {
    title: 'Crane Operator',
    condition: `Buy the ${vehicleByClass(CRANE_CLASS).name.toLowerCase()}.`,
  },
  lakeExplorer: { title: 'Lake Explorer', condition: 'Cast in every lake.' },
  bombSquad: {
    title: 'Bomb Squad',
    condition: `Defuse ${BOMB_SQUAD_TARGET} hazards with the Bomb Disposal Kit.`,
  },
  legendHunter: { title: 'Legend Hunter', condition: 'Find anything Legendary.' },
  secondTry: { title: 'Second Try', condition: 'Lift an item that was stuck before.' },
  signalReader: {
    title: 'Signal Reader',
    condition: `Catch ${SIGNAL_READER_TARGET} items from cells your detector read as Valuable.`,
  },
  nightOwl: { title: 'Night Owl', condition: 'Cast at night.' },
  rainmaker: { title: 'Rainmaker', condition: 'Cast in the rain.' },
  archivist: {
    title: 'Archivist',
    condition: `Find all ${JOURNAL_SUBJECTS.length} entries of the item journal.`,
  },
  naturalist: {
    title: 'Naturalist',
    condition: `See all ${WILDLIFE_SPECIES.length} species of the wildlife journal.`,
  },
};

/** A detector reading of one cell. */
interface Reading {
  readonly at: number;
  readonly value: number;
}

function cellKey(lakeId: number, cell: number): string {
  return `${lakeId}:${cell}`;
}

/** Every reading of every scanned cell, in scan order. */
function readingsOf(scans: readonly OwnScan[]): Map<string, Reading[]> {
  const readings = new Map<string, Reading[]>();
  for (const scan of scans) {
    scanWindow(scan.centerCell, scan.radius).forEach((cell, index) => {
      const value = scan.signals[index];
      if (value === undefined) return;
      const key = cellKey(scan.lakeId, cell);
      const list = readings.get(key) ?? [];
      list.push({ at: scan.timestamp, value });
      readings.set(key, list);
    });
  }
  return readings;
}

/** The latest reading taken at or before `time`. */
function readingAt(readings: readonly Reading[] | undefined, time: number): Reading | undefined {
  let latest: Reading | undefined;
  for (const reading of readings ?? []) {
    if (reading.at <= time) latest = reading;
  }
  return latest;
}

/** What the record book adds up to. */
interface Tally {
  readonly caught: number;
  readonly junk: number;
  readonly safesOpened: number;
  readonly heavyLift: boolean;
  readonly legendary: boolean;
  readonly defused: number;
  readonly secondTry: boolean;
  readonly signalCatches: number;
  /** A cast at night on the in game clock. */
  readonly nightCast: boolean;
  /** A cast while it rained. */
  readonly rainCast: boolean;
}

function tallyOf(input: BadgeInput): Tally {
  const readings = readingsOf(input.scans);
  // The latest own cast at each cell that hooked the object lying there. A drifter neither ends
  // nor starts the story of a cell (ADR 0015).
  const lastHooked = new Map<string, OwnRecord>();
  let caught = 0;
  let junk = 0;
  let safesOpened = 0;
  let heavyLift = false;
  let legendary = false;
  let defused = 0;
  let secondTry = false;
  let signalCatches = 0;
  let nightCast = false;
  let rainCast = false;

  for (const record of input.records) {
    // Every cast counts for the sky badges, whatever it brought up.
    if (!nightCast && isNightAt(record.timestamp)) nightCast = true;
    if (!rainCast && isRainingAt(record.timestamp)) rainCast = true;
    const key = cellKey(record.lakeId, record.cell);
    const previous = lastHooked.get(key);
    if (record.hooked) lastHooked.set(key, record);

    if (record.result === CAST_RESULT.hazard) {
      if (input.bombKitSince !== undefined && record.timestamp >= input.bombKitSince) defused += 1;
      continue;
    }
    if (record.result !== CAST_RESULT.caught) continue;

    caught += 1;
    const held = heldItem(record);
    if (held.grams >= HEAVY_LIFTER_GRAMS) heavyLift = true;
    if (held.kind === 'item') {
      if (held.item.tier === TIER.junk) junk += 1;
      if (held.item.tier === TIER.legendary) legendary = true;
    } else {
      if (record.opened && SAFE_CODES.has(held.container.code)) safesOpened += 1;
      if (held.content?.tier === TIER.legendary) legendary = true;
    }

    // A drifter is not the object of the cell: a stuck one or a signal never pointed at it.
    if (!record.hooked) continue;

    // The previous own cast at this cell was stuck: the object came up on a later try.
    if (previous !== undefined && isStuckResult(previous.result)) secondTry = true;

    // A Valuable reading counts for the first own hooked cast at the cell after the scan only.
    const reading = readingAt(readings.get(key), record.timestamp);
    if (
      reading?.value === DETECTOR_SIGNAL.valuable &&
      (previous === undefined || previous.timestamp < reading.at)
    ) {
      signalCatches += 1;
    }
  }

  return {
    caught,
    junk,
    safesOpened,
    heavyLift,
    legendary,
    defused,
    secondTry,
    signalCatches,
    nightCast,
    rainCast,
  };
}

function reached(id: BadgeId, earned: boolean): BadgeState {
  return { id, ...TEXT[id], earned };
}

function counted(id: BadgeId, current: number, target: number): BadgeState {
  return {
    id,
    ...TEXT[id],
    earned: current >= target,
    progress: { current: Math.min(current, target), target },
  };
}

/** Every badge of PRD 8.16 in its order, with what the player earned so far. */
export function badgesOf(input: BadgeInput): BadgeState[] {
  const tally = tallyOf(input);
  const lakesCast = LAKE_IDS.filter((lakeId) => (input.castsPerLake[lakeId - 1] ?? 0) > 0).length;
  const found = findCounts(input.records).size;
  return [
    reached('firstPull', tally.caught > 0),
    counted('junkCollector', tally.junk, JUNK_COLLECTOR_TARGET),
    counted('safeCracker', tally.safesOpened, SAFE_CRACKER_TARGET),
    reached('heavyLifter', tally.heavyLift),
    reached('craneOperator', (input.magnetLevel[CRANE_CLASS - 1] ?? 0) > 0),
    counted('lakeExplorer', lakesCast, LAKE_IDS.length),
    counted('bombSquad', tally.defused, BOMB_SQUAD_TARGET),
    reached('legendHunter', tally.legendary),
    reached('secondTry', tally.secondTry),
    counted('signalReader', tally.signalCatches, SIGNAL_READER_TARGET),
    reached('nightOwl', tally.nightCast),
    reached('rainmaker', tally.rainCast),
    counted('archivist', found, JOURNAL_SUBJECTS.length),
    counted('naturalist', input.wildlifeSeen, WILDLIFE_SPECIES.length),
  ];
}

/** A `PurchaseRequested` event of the player. */
export interface PurchaseRequestLog {
  readonly args: { readonly purchaseId: bigint; readonly sku: number };
  readonly time: number;
}

/** A `PurchaseFinalized` event of the player. */
export interface PurchaseResultLog {
  readonly args: { readonly purchaseId: bigint; readonly success: boolean };
  readonly time: number;
}

/**
 * When the player got the Bomb Disposal Kit: the block time of the successful finalization of
 * a purchase whose request named the kit. Purchase ids count per player, so both lists must be
 * the events of one player. Undefined when no kit purchase succeeded.
 */
export function bombKitSince(
  requested: readonly PurchaseRequestLog[],
  finalized: readonly PurchaseResultLog[],
): number | undefined {
  const kitPurchases = new Set(
    requested.filter((log) => log.args.sku === BOMB_KIT_SKU).map((log) => log.args.purchaseId),
  );
  return finalized.find((log) => log.args.success && kitPurchases.has(log.args.purchaseId))?.time;
}
