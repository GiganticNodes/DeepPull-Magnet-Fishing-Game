import {
  TOOL_CLASSES,
  isLevel,
  isLocationId,
  isToolClass,
  type CableLevel,
  type LakeId,
  type LocationId,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * What the bot knows about its wallet when it decides: the public state the contract shows to
 * everyone, and the values only the wallet may decrypt. Decrypted values stay in memory: they
 * are never logged or written anywhere.
 */

/** The public profile of a registered player (PRD 7.2), with the numbers the bot needs. */
export interface PlayerFacts {
  readonly location: LocationId;
  readonly vehicleClass: ToolClass;
  readonly arrivalTime: number;
  /** Time of the last cast, 0 before the first one. */
  readonly lastCastAt: number;
  readonly cableLevel: CableLevel;
  /** Bit mask of lake permits: lake 1 is bit 0. */
  readonly lakePermits: number;
  /** Magnet level per class (slot 0 is class 1), 0 when the vehicle is not owned. */
  readonly magnetLevel: readonly number[];
  /** Cargo level per vehicle. */
  readonly cargoLevel: readonly number[];
  /** Fuel units per vehicle. */
  readonly fuel: readonly number[];
  /** Cargo epoch per vehicle: it rises with every sale of that vehicle's cargo. */
  readonly cargoEpoch: readonly number[];
  readonly detectorLevel: number;
  readonly bombKit: boolean;
}

/** The decrypted values of the wallet. Never logged. */
export interface SecretFacts {
  readonly coins: bigint;
  /** Cargo weight per vehicle in grams, slot 0 is class 1. */
  readonly cargoGrams: readonly bigint[];
  /** Cargo value per vehicle in coins. */
  readonly cargoValue: readonly bigint[];
  /** Torn Treasure Maps held. */
  readonly maps: bigint;
}

/** The fixed window of the season and its pause flag. */
export interface SeasonFacts {
  readonly start: number;
  readonly end: number;
  readonly paused: boolean;
}

/** The fields of `getPlayer` the bot reads, as viem returns them. */
export interface RawPlayer {
  readonly registered: boolean;
  readonly location: number;
  readonly vehicleClass: number;
  readonly arrivalTime: bigint;
  readonly lastCastAt: bigint;
  readonly cableLevel: number;
  readonly lakePermits: number;
  readonly magnetLevel: readonly number[];
  readonly cargoLevel: readonly number[];
  readonly fuel: readonly number[];
  readonly cargoEpoch: readonly number[];
  readonly detectorLevel: number;
  readonly bombKit: boolean;
}

/**
 * The public profile of a player, or undefined when the wallet is not registered.
 *
 * @throws RangeError when the contract reports a value outside the rules.
 */
export function parsePlayer(raw: RawPlayer): PlayerFacts | undefined {
  if (!raw.registered) return undefined;
  if (!isLocationId(raw.location)) {
    throw new RangeError(`Location ${raw.location} is neither Town nor a lake.`);
  }
  if (!isToolClass(raw.vehicleClass)) {
    throw new RangeError(`Vehicle class ${raw.vehicleClass} is outside 1 to 4.`);
  }
  if (!isLevel(raw.cableLevel)) {
    throw new RangeError(`Cable level ${raw.cableLevel} is outside 1 to 3.`);
  }
  return {
    location: raw.location,
    vehicleClass: raw.vehicleClass,
    arrivalTime: Number(raw.arrivalTime),
    lastCastAt: Number(raw.lastCastAt),
    cableLevel: raw.cableLevel,
    lakePermits: raw.lakePermits,
    magnetLevel: [...raw.magnetLevel],
    cargoLevel: [...raw.cargoLevel],
    fuel: [...raw.fuel],
    cargoEpoch: [...raw.cargoEpoch],
    detectorLevel: raw.detectorLevel,
    bombKit: raw.bombKit,
  };
}

/** The value of a per class list for one class. */
export function forVehicle<T>(values: readonly T[], vehicleClass: ToolClass, fallback: T): T {
  return values[vehicleClass - 1] ?? fallback;
}

/** Vehicles the player owns, smallest first. A vehicle is owned when its magnet level is not 0. */
export function ownedVehicles(player: Pick<PlayerFacts, 'magnetLevel'>): ToolClass[] {
  return TOOL_CLASSES.filter((vehicleClass) => forVehicle(player.magnetLevel, vehicleClass, 0) > 0);
}

export function hasPermit(player: Pick<PlayerFacts, 'lakePermits'>, lakeId: LakeId): boolean {
  return (player.lakePermits & (1 << (lakeId - 1))) !== 0;
}
