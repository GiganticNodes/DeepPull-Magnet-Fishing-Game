import type { PlayerFacts, SecretFacts } from '../src/facts.ts';
import { Knowledge } from '../src/knowledge.ts';
import type { Situation } from '../src/policy.ts';
import { TARGET_PLANS } from '../src/targets.ts';

/** A freshly registered player in Town: starter car, rope level 1, cable 1, Village Pond. */
export function player(overrides: Partial<PlayerFacts> = {}): PlayerFacts {
  return {
    location: 0,
    vehicleClass: 1,
    arrivalTime: 0,
    lastCastAt: 0,
    cableLevel: 1,
    lakePermits: 0b0001,
    magnetLevel: [1, 0, 0, 0],
    cargoLevel: [1, 1, 1, 1],
    fuel: [0, 0, 0, 0],
    cargoEpoch: [0, 0, 0, 0],
    detectorLevel: 0,
    bombKit: false,
    ...overrides,
  };
}

export function secret(overrides: Partial<SecretFacts> = {}): SecretFacts {
  return {
    coins: 50n,
    cargoGrams: [0n, 0n, 0n, 0n],
    cargoValue: [0n, 0n, 0n, 0n],
    maps: 0n,
    ...overrides,
  };
}

/** The chain time of the fixtures: well inside the season. */
export const NOW = 1_800_000_000;

export function situation(overrides: Partial<Situation> = {}): Situation {
  return {
    now: NOW,
    season: { start: NOW - 86_400, end: NOW + 30 * 86_400, paused: false },
    player: player(),
    secret: secret(),
    pendingPurchase: false,
    plan: TARGET_PLANS.heavyTruck,
    knowledge: new Knowledge(),
    salt: 0,
    ...overrides,
  };
}
