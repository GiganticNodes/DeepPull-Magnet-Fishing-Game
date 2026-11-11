import { ZONE_CELLS, castOutcome, reachableZones, roundTripRate } from '@deeppull/economy-sim';
import {
  CELL_COOLDOWN_SECONDS,
  FUEL_PRICE_PER_UNIT,
  LAKE_IDS,
  MIN_CAST_INTERVAL_SECONDS,
  TOOL_CLASSES,
  cargoCapacityGrams,
  forClass,
  fuelSku,
  fuelUnits,
  isLevel,
  isToolAllowed,
  lakeById,
  magnetCapacityGrams,
  travelSeconds,
  vehicleByClass,
  type LakeId,
  type LocationId,
  type ToolClass,
} from '@deeppull/game-data';

import {
  forVehicle,
  hasPermit,
  ownedVehicles,
  type PlayerFacts,
  type SeasonFacts,
  type SecretFacts,
} from './facts.ts';
import type { KnowledgeView, LakeView } from './knowledge.ts';
import { nextPurchase, priceOf } from './targets.ts';

/**
 * The policy of the demo bot: given everything the wallet knows, the next move along its plan.
 * It plays like the simulated player of `tools/economy-sim` (PRD 9.2): buy the plan in order,
 * fish the lake with the best estimated income with the strongest tool allowed there, cast the
 * best cell off cooldown, come back to stuck cells once the tool is strong enough, open caught
 * containers at once, and drive back to sell when the hold is full or the next purchase is
 * affordable.
 *
 * It obeys the public rules of the contract like a player: it waits for the arrival, for the
 * minimum interval between casts, and for the cell cooldown instead of sending a transaction
 * that would revert, and it never sets off without the fuel for the way back. The contract
 * enforces every rule; the policy only keeps the bot from asking for what the contract refuses.
 */

/** Behavior assumptions of the bot. Game numbers all come from `@deeppull/game-data`. */
export const BOT_ASSUMPTIONS = {
  /** Seconds the bot spends in Town per trip: selling, buying, and fuel. */
  townSeconds: 30,
  /** A fishing session is rated as at most this many minutes long. */
  maxFillMinutes: 25,
  /** With coins in the hold, the bot leaves when no cell comes off cooldown within this. */
  maxWaitSeconds: 240,
  /** The bot looks again after this many seconds while the game is paused. */
  pausePollSeconds: 60,
} as const;

/** Why the bot waits. Every reason is a public rule of the contract or of the season. */
export type WaitReason = 'seasonStart' | 'paused' | 'arrival' | 'interval' | 'cooldown';

/** One move of the bot. */
export type BotAction =
  /** Register the wallet: one transaction from the wallet, no session key. */
  | { readonly kind: 'register' }
  /** Finish the purchase that waits for its KMS proof. */
  | { readonly kind: 'settlePurchase' }
  /** Do nothing until this chain time. */
  | { readonly kind: 'wait'; readonly until: number; readonly reason: WaitReason }
  | { readonly kind: 'travel'; readonly destination: LocationId; readonly vehicleClass: ToolClass }
  | { readonly kind: 'tow' }
  | { readonly kind: 'cast'; readonly cell: number; readonly toolClass: ToolClass }
  | { readonly kind: 'open'; readonly recordId: bigint }
  | { readonly kind: 'useMap'; readonly cell: number }
  | { readonly kind: 'sell'; readonly vehicleClass: ToolClass }
  | { readonly kind: 'buy'; readonly sku: number; readonly quantity: number }
  /** The plan is complete: everything bought, the cargo sold, the wallet parked in Town. */
  | { readonly kind: 'done' }
  /** The season is over: nothing can be played any more. */
  | { readonly kind: 'seasonOver' };

/** Everything the policy decides from. */
export interface Situation {
  /** The current chain time in seconds. */
  readonly now: number;
  readonly season: SeasonFacts;
  /** The public profile, or undefined when the wallet is not registered. */
  readonly player: PlayerFacts | undefined;
  /** The decrypted values of the wallet. */
  readonly secret: SecretFacts;
  /** Whether a purchase of the wallet waits for its finalization. */
  readonly pendingPurchase: boolean;
  /** The purchases of the target stage, in order. */
  readonly plan: readonly number[];
  readonly knowledge: KnowledgeView;
  /**
   * A number that differs between wallets. Among equally good cells each wallet prefers a
   * different one, so two bots in the shared lake do not reach for the same cell.
   */
  readonly salt: number;
}

/** A cell is worth this much when the bot knows its tool lifts what lies there. */
const KNOWN_FIND_VALUE = Number.MAX_SAFE_INTEGER;

function wait(until: number, reason: WaitReason): BotAction {
  return { kind: 'wait', until, reason };
}

/** Lifting capacity of an owned magnet in grams, 0 when it is not owned. */
function capacityOf(player: PlayerFacts, toolClass: ToolClass): number {
  const level = forVehicle(player.magnetLevel, toolClass, 0);
  return isLevel(level) ? magnetCapacityGrams(toolClass, level) : 0;
}

/**
 * The strongest tool the player can cast with here: owned, allowed at the lake, and carried.
 * The hand rope is always carried; a winch or crane magnet works from its own vehicle only.
 */
export function bestTool(player: PlayerFacts, lakeId: LakeId): ToolClass | undefined {
  return TOOL_CLASSES.filter(
    (toolClass) =>
      capacityOf(player, toolClass) > 0 &&
      (toolClass === 1 || toolClass === player.vehicleClass) &&
      isToolAllowed(lakeId, toolClass),
  ).at(-1);
}

/** The best cell to cast, or when none is castable now, when the next one will be. */
export type CellPick =
  | { readonly kind: 'cell'; readonly cell: number }
  | { readonly kind: 'none'; readonly readyAt: number | undefined };

/**
 * The cell with the highest expected coins that the cable reaches and that is off cooldown.
 * Cells known to hold something the tool lifts (a stuck object that fits now, a treasure map
 * find) come first; cells known to hold something too heavy are skipped.
 */
export function pickCell(
  lakeId: LakeId,
  capacityGrams: number,
  cableLevel: PlayerFacts['cableLevel'],
  lake: LakeView,
  now: number,
  salt: number,
): CellPick {
  let best: number[] = [];
  let bestValue = 0;
  let readyAt: number | undefined;
  for (const zone of reachableZones(cableLevel)) {
    const zoneValue = castOutcome(lakeId, zone, capacityGrams).coins;
    for (const cell of ZONE_CELLS[zone]) {
      const note = lake.notes.get(cell);
      if (note?.liftableFrom !== undefined && note.liftableFrom > capacityGrams) continue;
      const lastCastAt = lake.lastCastAt.get(cell);
      if (lastCastAt !== undefined && now < lastCastAt + CELL_COOLDOWN_SECONDS) {
        const ready = lastCastAt + CELL_COOLDOWN_SECONDS;
        if (readyAt === undefined || ready < readyAt) readyAt = ready;
        continue;
      }
      const known = note?.treasure === true || note?.liftableFrom !== undefined;
      const value = known ? KNOWN_FIND_VALUE : zoneValue;
      if (value > bestValue) {
        best = [cell];
        bestValue = value;
      } else if (value === bestValue && value > 0) {
        best.push(cell);
      }
    }
  }
  const cell = best[salt % Math.max(1, best.length)];
  return cell === undefined ? { kind: 'none', readyAt } : { kind: 'cell', cell };
}

/** A trip from Town to a lake, and the fuel to buy before it. */
export interface TripChoice {
  readonly lakeId: LakeId;
  readonly vehicleClass: ToolClass;
  /** Fuel units to buy first, 0 when the tank covers the round trip. */
  readonly fuelToBuy: number;
}

/**
 * The trip with the best estimated net income per minute that the player can afford: every
 * owned vehicle to every lake its permit and its road allow. A vehicle sets off only with the
 * fuel for the way there and back; when that has to be bought, the tank is filled if the coins
 * allow, else topped up to the round trip. The starter car needs no fuel, so a trip is always
 * possible.
 */
export function chooseTrip(player: PlayerFacts, coins: bigint): TripChoice {
  let best: { trip: TripChoice; rate: number } | undefined;
  for (const vehicleClass of ownedVehicles(player)) {
    const capacityGrams = capacityOf(player, vehicleClass);
    const tank = vehicleByClass(vehicleClass).tankUnits;
    const fuel = forVehicle(player.fuel, vehicleClass, 0);
    const cargoLevel = forVehicle(player.cargoLevel, vehicleClass, 1);
    for (const lakeId of LAKE_IDS) {
      if (!hasPermit(player, lakeId) || !isToolAllowed(lakeId, vehicleClass)) continue;
      const roundTrip = 2 * fuelUnits(0, lakeId, vehicleClass);
      const shortfall = Math.max(0, roundTrip - fuel);
      if (shortfall > tank - fuel || coins < BigInt(shortfall * FUEL_PRICE_PER_UNIT)) continue;
      const fillUp = tank - fuel;
      const fuelToBuy =
        shortfall === 0 ? 0 : coins >= BigInt(fillUp * FUEL_PRICE_PER_UNIT) ? fillUp : shortfall;
      const rate = roundTripRate(lakeId, vehicleClass, capacityGrams, player.cableLevel, {
        tripSeconds: 2 * travelSeconds(0, lakeId) + BOT_ASSUMPTIONS.townSeconds,
        fuelCoins: roundTrip * FUEL_PRICE_PER_UNIT,
        cargoCapacityGrams: cargoCapacityGrams(vehicleClass, isLevel(cargoLevel) ? cargoLevel : 1),
        maxFillMinutes: BOT_ASSUMPTIONS.maxFillMinutes,
      });
      if (best === undefined || rate > best.rate) {
        best = { trip: { lakeId, vehicleClass, fuelToBuy }, rate };
      }
    }
  }
  // Registration gives the starter car and the Village Pond permit, and the car burns no fuel.
  return best?.trip ?? { lakeId: 1, vehicleClass: 1, fuelToBuy: 0 };
}

/**
 * Where to use a treasure map: the best cell of the deepest zone the cable reaches that is off
 * cooldown and holds nothing the bot knows of, so the find can be cast right after.
 */
function treasureCell(lake: LakeView, cableLevel: PlayerFacts['cableLevel'], now: number) {
  const zones = reachableZones(cableLevel);
  const deepest = zones.at(-1);
  if (deepest === undefined) return undefined;
  return ZONE_CELLS[deepest].find((cell) => {
    const lastCastAt = lake.lastCastAt.get(cell);
    const cooling = lastCastAt !== undefined && now < lastCastAt + CELL_COOLDOWN_SECONDS;
    return !cooling && !lake.notes.has(cell);
  });
}

function inTown(situation: Situation, player: PlayerFacts): BotAction {
  const { secret } = situation;
  // Every vehicle parks at the garage, so every hold is sold here.
  for (const vehicleClass of ownedVehicles(player)) {
    if (
      forVehicle(secret.cargoGrams, vehicleClass, 0n) > 0n ||
      forVehicle(secret.cargoValue, vehicleClass, 0n) > 0n
    ) {
      return { kind: 'sell', vehicleClass };
    }
  }
  const next = nextPurchase(situation.plan, player);
  if (next === undefined) return { kind: 'done' };
  if (secret.coins >= BigInt(priceOf(next))) return { kind: 'buy', sku: next, quantity: 1 };

  const trip = chooseTrip(player, secret.coins);
  if (trip.fuelToBuy > 0 && trip.vehicleClass !== 1) {
    return { kind: 'buy', sku: fuelSku(trip.vehicleClass), quantity: trip.fuelToBuy };
  }
  return { kind: 'travel', destination: trip.lakeId, vehicleClass: trip.vehicleClass };
}

function atLake(situation: Situation, player: PlayerFacts, lakeId: LakeId): BotAction {
  const { secret, now } = situation;
  const vehicle = player.vehicleClass;
  // Stranded: the tank no longer covers the way back. Only a tow brings the vehicle home.
  if (forVehicle(player.fuel, vehicle, 0) < fuelUnits(lakeId, 0, vehicle)) return { kind: 'tow' };

  const home: BotAction = { kind: 'travel', destination: 0, vehicleClass: vehicle };
  const next = nextPurchase(situation.plan, player);
  const cargoValue = forVehicle(secret.cargoValue, vehicle, 0n);
  if (next === undefined || situation.knowledge.cargoFull(vehicle)) return home;
  // The next purchase is affordable once the hold is sold: drive back and buy it.
  if (secret.coins + cargoValue >= BigInt(priceOf(next))) return home;

  const toolClass = bestTool(player, lakeId);
  if (toolClass === undefined) return home;
  const lake = situation.knowledge.lake(lakeId);

  if (secret.maps > 0n && !lakeById(lakeId).shared) {
    const cell = treasureCell(lake, player.cableLevel, now);
    if (cell !== undefined) return { kind: 'useMap', cell };
  }

  const pick = pickCell(
    lakeId,
    capacityOf(player, toolClass),
    player.cableLevel,
    lake,
    now,
    situation.salt,
  );
  if (pick.kind === 'cell') {
    if (player.lastCastAt !== 0) {
      const readyAt = player.lastCastAt + forClass(MIN_CAST_INTERVAL_SECONDS, toolClass);
      if (now < readyAt) return wait(readyAt, 'interval');
    }
    return { kind: 'cast', cell: pick.cell, toolClass };
  }
  // Every cell is murky. Wait when it clears soon, or when there is nothing to sell anyway.
  if (
    pick.readyAt !== undefined &&
    (cargoValue === 0n || pick.readyAt - now <= BOT_ASSUMPTIONS.maxWaitSeconds)
  ) {
    return wait(pick.readyAt, 'cooldown');
  }
  return home;
}

/** The next move of the bot. */
export function decide(situation: Situation): BotAction {
  const { now, season, player } = situation;
  // A purchase can be finished at any time, also after the season, and it blocks the next one.
  if (situation.pendingPurchase) return { kind: 'settlePurchase' };
  if (now >= season.end) return { kind: 'seasonOver' };
  if (now < season.start) return wait(season.start, 'seasonStart');
  if (player === undefined) return { kind: 'register' };
  if (season.paused) return wait(now + BOT_ASSUMPTIONS.pausePollSeconds, 'paused');
  if (now < player.arrivalTime) return wait(player.arrivalTime, 'arrival');

  // Containers count for nothing once their hold is sold, so they are opened first.
  const [container] = situation.knowledge.toOpen;
  if (container !== undefined) return { kind: 'open', recordId: container.recordId };

  return player.location === 0
    ? inTown(situation, player)
    : atLake(situation, player, player.location);
}
