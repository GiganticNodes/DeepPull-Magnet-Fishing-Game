import {
  DETECTOR_LEVELS,
  TOWN,
  forLevel,
  isLevel,
  lakeById,
  vehicleByClass,
  type LocationId,
} from '@deeppull/game-data';

import { forVehicle, ownedVehicles, type PlayerFacts } from './facts.ts';
import { purchasesMade, type TargetStage } from './targets.ts';

/**
 * Plain words for the public state of a wallet, for the log and the status report. Nothing here
 * reads a decrypted value.
 */

export function locationName(location: LocationId): string {
  return location === 0 ? TOWN.name : lakeById(location).name;
}

/** The tools the player owns with their levels, the cable, and the detector. */
export function describeKit(player: PlayerFacts): string {
  const tools = ownedVehicles(player).map(
    (vehicleClass) =>
      `${vehicleByClass(vehicleClass).toolName} L${forVehicle(player.magnetLevel, vehicleClass, 0)}`,
  );
  const detector = isLevel(player.detectorLevel)
    ? forLevel(DETECTOR_LEVELS, player.detectorLevel).name
    : 'no detector';
  return `${tools.join(', ')}; cable L${player.cableLevel}; ${detector}`;
}

/** Where the player is and with which vehicle. */
export function describePlace(player: PlayerFacts): string {
  return `${locationName(player.location)} with the ${vehicleByClass(player.vehicleClass).name}`;
}

/** How far the plan of a stage is bought. */
export function describeProgress(
  target: TargetStage,
  plan: readonly number[],
  player: PlayerFacts,
): string {
  return `${target} ${purchasesMade(plan, player)}/${plan.length}`;
}
