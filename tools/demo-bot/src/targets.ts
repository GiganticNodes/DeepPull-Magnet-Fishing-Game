import {
  MAIN_PROGRESSION,
  SKU_FAMILY,
  cableSku,
  detectorSku,
  shopItemBySku,
  skuFamily,
  skuIndex,
  vehicleSku,
} from '@deeppull/game-data';

import type { PlayerFacts } from './facts.ts';

/**
 * The stages the demo and judge wallets are played to (PRD 18.3). Each stage is a list of
 * purchases: the main progression of PRD 9.2 up to a point, then what the stage adds.
 */

export const TARGET_STAGES = ['rope', 'heavyTruck', 'craneDetector3'] as const;

export type TargetStage = (typeof TARGET_STAGES)[number];

export function isTargetStage(value: string): value is TargetStage {
  return (TARGET_STAGES as readonly string[]).includes(value);
}

/** The main progression up to and including one of its purchases. */
function progressionThrough(sku: number): number[] {
  const index = MAIN_PROGRESSION.indexOf(sku);
  if (index === -1) throw new RangeError(`SKU ${sku} is not part of the main progression.`);
  return MAIN_PROGRESSION.slice(0, index + 1);
}

/**
 * The purchases of each stage, in the order they are bought.
 *
 * - `rope`: the rope stage before the pickup: rope magnet levels 2 and 3 and cable level 2.
 * - `heavyTruck`: the main progression up to the heavy truck.
 * - `craneDetector3`: the main progression up to the crane truck, then the detector up to the
 *   level 3 Deep seeker (levels are bought in order).
 */
export const TARGET_PLANS: Readonly<Record<TargetStage, readonly number[]>> = {
  rope: progressionThrough(cableSku(2)),
  heavyTruck: progressionThrough(vehicleSku(3)),
  craneDetector3: [
    ...progressionThrough(vehicleSku(4)),
    detectorSku(1),
    detectorSku(2),
    detectorSku(3),
  ],
};

/** Magnet and cargo indexes are `(class - 1) * 4 + level`. */
const LEVEL_SLOTS = 4;

/**
 * Whether the public state of a player shows a purchase as made. Only the SKU families a plan
 * holds are known here; anything else counts as not owned.
 */
export function isOwned(player: PlayerFacts, sku: number): boolean {
  const index = skuIndex(sku);
  switch (skuFamily(sku)) {
    case SKU_FAMILY.magnet:
      return (player.magnetLevel[Math.floor(index / LEVEL_SLOTS)] ?? 0) >= index % LEVEL_SLOTS;
    case SKU_FAMILY.vehicle:
      return (player.magnetLevel[index - 1] ?? 0) > 0;
    case SKU_FAMILY.cable:
      return player.cableLevel >= index;
    case SKU_FAMILY.permit:
      return (player.lakePermits & (1 << (index - 1))) !== 0;
    case SKU_FAMILY.detector:
      return player.detectorLevel >= index;
    default:
      return false;
  }
}

/** The first purchase of a plan that the player has not made, or undefined when all are made. */
export function nextPurchase(plan: readonly number[], player: PlayerFacts): number | undefined {
  return plan.find((sku) => !isOwned(player, sku));
}

/** How many purchases of a plan the player has made, for progress reports. */
export function purchasesMade(plan: readonly number[], player: PlayerFacts): number {
  return plan.filter((sku) => isOwned(player, sku)).length;
}

/** The coin price of one purchase. */
export function priceOf(sku: number): number {
  return shopItemBySku(sku).price;
}

/** The shop name of a purchase, for the log. */
export function labelOf(sku: number): string {
  return shopItemBySku(sku).label;
}
