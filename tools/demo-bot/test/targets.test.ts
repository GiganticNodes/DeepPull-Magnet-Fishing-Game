import {
  MAIN_PROGRESSION,
  BOMB_KIT_SKU,
  cableSku,
  detectorSku,
  magnetSku,
  vehicleSku,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  TARGET_PLANS,
  isOwned,
  isTargetStage,
  nextPurchase,
  priceOf,
  purchasesMade,
} from '../src/targets.ts';
import { player } from './fixtures.ts';

describe('TARGET_PLANS', () => {
  it('plays the rope stage up to cable level 2, before the pickup', () => {
    expect(TARGET_PLANS.rope).toEqual([magnetSku(1, 2), magnetSku(1, 3), cableSku(2)]);
  });

  it('follows the main progression up to the heavy truck', () => {
    expect(TARGET_PLANS.heavyTruck).toEqual(MAIN_PROGRESSION.slice(0, 8));
    expect(TARGET_PLANS.heavyTruck.at(-1)).toBe(vehicleSku(3));
  });

  it('adds the three detector levels after the crane truck', () => {
    expect(TARGET_PLANS.craneDetector3.slice(0, 11)).toEqual(MAIN_PROGRESSION.slice(0, 11));
    expect(TARGET_PLANS.craneDetector3.slice(10)).toEqual([
      vehicleSku(4),
      detectorSku(1),
      detectorSku(2),
      detectorSku(3),
    ]);
  });

  it('costs what PRD 9.2 and 8.9 list (the permit coins moved into the vehicles, ADR 0014)', () => {
    const total = (plan: readonly number[]): number =>
      plan.reduce((sum, sku) => sum + priceOf(sku), 0);
    expect(total(TARGET_PLANS.rope)).toBe(480);
    expect(total(TARGET_PLANS.heavyTruck)).toBe(6_480);
    expect(total(TARGET_PLANS.craneDetector3)).toBe(18_880 + 7_900);
  });
});

describe('isTargetStage', () => {
  it('knows the three stages and nothing else', () => {
    expect(['rope', 'heavyTruck', 'craneDetector3'].every(isTargetStage)).toBe(true);
    expect(isTargetStage('crane')).toBe(false);
  });
});

describe('isOwned', () => {
  it('reads every family of the plans from the public profile', () => {
    const kit = player({
      magnetLevel: [3, 2, 0, 0],
      cableLevel: 2,
      detectorLevel: 1,
    });
    expect(isOwned(kit, magnetSku(1, 3))).toBe(true);
    expect(isOwned(kit, magnetSku(2, 3))).toBe(false);
    expect(isOwned(kit, vehicleSku(2))).toBe(true);
    expect(isOwned(kit, vehicleSku(3))).toBe(false);
    expect(isOwned(kit, cableSku(2))).toBe(true);
    expect(isOwned(kit, cableSku(3))).toBe(false);
    // The retired permit family 4 is never owned (ADR 0014).
    expect(isOwned(kit, 4 * 256 + 3)).toBe(false);
    expect(isOwned(kit, detectorSku(1))).toBe(true);
    expect(isOwned(kit, detectorSku(2))).toBe(false);
    expect(isOwned(kit, BOMB_KIT_SKU)).toBe(false);
  });
});

describe('nextPurchase', () => {
  it('names the first purchase not made, and nothing once the plan is complete', () => {
    expect(nextPurchase(TARGET_PLANS.rope, player())).toBe(magnetSku(1, 2));
    const roped = player({ magnetLevel: [3, 0, 0, 0] });
    expect(nextPurchase(TARGET_PLANS.rope, roped)).toBe(cableSku(2));
    expect(purchasesMade(TARGET_PLANS.rope, roped)).toBe(2);
    expect(
      nextPurchase(TARGET_PLANS.rope, player({ magnetLevel: [3, 0, 0, 0], cableLevel: 2 })),
    ).toBe(undefined);
  });
});
