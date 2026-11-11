import {
  LOCATIONS,
  TOOL_CLASSES,
  TOW_TIME_FACTOR,
  fuelUnits,
  isLocationId,
  isToolAllowed,
  isToolClass,
  roadMeters,
  travelSeconds,
  type Location,
  type LocationId,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * Travel as the map shows it (PRD 8.3). These functions mirror the public rules of `travel`
 * so that the map can say why a trip is not possible. The contract enforces the rules; nothing
 * here decides anything.
 */

/** The public facts of a player that travel depends on. */
export interface Traveler {
  readonly location: number;
  readonly vehicleClass: number;
  /** Bit mask of lake permits: lake 1 is bit 0. */
  readonly lakePermits: number;
  /** Magnet level per class. A vehicle is owned when its magnet level is not zero. */
  readonly magnetLevel: readonly number[];
  /** Fuel units per vehicle. */
  readonly fuel: readonly number[];
}

export type TravelBlocker = 'permit' | 'vehicle' | 'fuel';

export interface TravelOption {
  readonly destination: Location;
  readonly meters: number;
  /** The minimum travel time the contract enforces. */
  readonly seconds: number;
  readonly fuelNeeded: number;
  /** Why the trip cannot start, when it cannot. */
  readonly blocker: TravelBlocker | undefined;
}

/** Where the player is. The contract stores Town or a lake and nothing else. */
export function locationOf(traveler: Pick<Traveler, 'location'>): LocationId {
  if (!isLocationId(traveler.location)) {
    throw new RangeError(`Location ${traveler.location} is neither Town nor a lake.`);
  }
  return traveler.location;
}

/** The vehicle the player drives. */
export function vehicleOf(traveler: Pick<Traveler, 'vehicleClass'>): ToolClass {
  if (!isToolClass(traveler.vehicleClass)) {
    throw new RangeError(`Vehicle class ${traveler.vehicleClass} is outside 1 to 4.`);
  }
  return traveler.vehicleClass;
}

export function ownedVehicles(traveler: Pick<Traveler, 'magnetLevel'>): ToolClass[] {
  return TOOL_CLASSES.filter((vehicleClass) => (traveler.magnetLevel[vehicleClass - 1] ?? 0) > 0);
}

/** Vehicles the player may set off with: any owned one in Town, the current one elsewhere. */
export function selectableVehicles(traveler: Traveler): ToolClass[] {
  return locationOf(traveler) === 0 ? ownedVehicles(traveler) : [vehicleOf(traveler)];
}

export function fuelIn(traveler: Pick<Traveler, 'fuel'>, vehicleClass: ToolClass): number {
  return traveler.fuel[vehicleClass - 1] ?? 0;
}

function blockerOf(
  traveler: Traveler,
  destination: Location,
  vehicleClass: ToolClass,
  fuelNeeded: number,
): TravelBlocker | undefined {
  if (destination.id !== 0) {
    if ((traveler.lakePermits & (1 << (destination.id - 1))) === 0) return 'permit';
    if (!isToolAllowed(destination.id, vehicleClass)) return 'vehicle';
  }
  return fuelIn(traveler, vehicleClass) < fuelNeeded ? 'fuel' : undefined;
}

/** Every place the player can set off for with a vehicle, in the order of the map. */
export function travelOptions(traveler: Traveler, vehicleClass: ToolClass): TravelOption[] {
  const from = locationOf(traveler);
  return LOCATIONS.filter((destination) => destination.id !== from).map((destination) => {
    const fuelNeeded = fuelUnits(from, destination.id, vehicleClass);
    return {
      destination,
      meters: roadMeters(from, destination.id),
      seconds: travelSeconds(from, destination.id),
      fuelNeeded,
      blocker: blockerOf(traveler, destination, vehicleClass, fuelNeeded),
    };
  });
}

/** True at a lake when the tank cannot cover the way back to Town: only a tow helps. */
export function needsTow(traveler: Traveler): boolean {
  const from = locationOf(traveler);
  if (from === 0) return false;
  const vehicleClass = vehicleOf(traveler);
  return fuelIn(traveler, vehicleClass) < fuelUnits(from, 0, vehicleClass);
}

/** How long a tow from a lake takes: twice the minimum travel time. */
export function towSeconds(from: LocationId): number {
  return TOW_TIME_FACTOR * travelSeconds(from, 0);
}
