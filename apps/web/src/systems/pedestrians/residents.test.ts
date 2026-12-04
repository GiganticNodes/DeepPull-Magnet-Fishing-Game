import { describe, expect, it } from 'vitest';

import { CHARACTER_SLOTS } from '../../entities/characters/roster.ts';
import { placeKind, trafficDensity } from '../traffic/traffic-spawn.ts';
import { trafficNetwork } from '../traffic/traffic-network.ts';
import {
  PEDESTRIAN_CAP,
  RESIDENT_MODELS,
  pedestrianTarget,
  residentModels,
  stepAsideSide,
  walkerReaction,
  type Passer,
} from './residents.ts';

const WALKER = { x: 0, z: 0, heading: 0 };

function passer(overrides: Partial<Passer>): Passer {
  return { x: 0, z: 10, vx: 0, vz: 0, radius: 0.3, vehicle: false, ...overrides };
}

describe('residents', () => {
  it('never walks a quest character as a resident', () => {
    const characters = Object.values(CHARACTER_SLOTS);
    for (const id of RESIDENT_MODELS) expect(characters).not.toContain(id);
    // Even when handed in, the key characters are filtered out.
    expect(residentModels(characters)).toEqual([]);
  });

  it('puts most residents in Town, a few in a settlement, and none in the wild', () => {
    const network = trafficNetwork();
    expect(placeKind(network, 5, 5)).toBe('town');
    expect(placeKind(network, 4000, 4000)).toBe('wild');
    expect(trafficDensity(network, 4000, 4000)).toBe(0);
    const town = pedestrianTarget('town', 'high', 0, 0, 6);
    const hamlet = pedestrianTarget('settlement', 'high', 0, 0, 6);
    expect(town).toBe(PEDESTRIAN_CAP.high);
    expect(hamlet).toBeGreaterThan(0);
    expect(hamlet).toBeLessThan(town);
    expect(pedestrianTarget('road', 'high', 0, 0, 6)).toBe(0);
    expect(pedestrianTarget('wild', 'high', 0, 0, 6)).toBe(0);
    expect(pedestrianTarget('town', 'low', 0, 0, 6)).toBeLessThan(town);
  });

  it('thins out at night, goes home in the rain, and stays away without models', () => {
    const day = pedestrianTarget('town', 'high', 0, 0, 6);
    const night = pedestrianTarget('town', 'high', 1, 0, 6);
    expect(night).toBeGreaterThan(0);
    expect(night).toBeLessThan(day);
    expect(pedestrianTarget('town', 'high', 0, 1, 6)).toBe(0);
    expect(pedestrianTarget('town', 'high', 0, 0, 0)).toBe(0);
  });

  it('startles at a fast car, steps aside from someone coming, and glances at a bystander', () => {
    expect(walkerReaction(WALKER, passer({ z: 4, vz: -8, radius: 1, vehicle: true }))).toBe(
      'startle',
    );
    // Run into on foot at a run.
    expect(walkerReaction(WALKER, passer({ z: 0.6, vz: -3 }))).toBe('startle');
    // Someone walking straight at the walker from 4 m.
    expect(walkerReaction(WALKER, passer({ z: 4, vz: -1.5 }))).toBe('stepAside');
    // Someone walking past well to the side.
    expect(walkerReaction(WALKER, passer({ x: 3, z: 4, vz: -1.5 }))).toBe('none');
    // A bystander close by.
    expect(walkerReaction(WALKER, passer({ x: 1.5, z: 1 }))).toBe('glance');
    // A parked car close by is neither a threat nor someone to glance at.
    expect(walkerReaction(WALKER, passer({ x: 3, radius: 1, vehicle: true }))).toBe('none');
  });

  it('steps away from the side the passer comes along', () => {
    // The walker's left is +X at heading 0.
    expect(stepAsideSide(WALKER, passer({ x: 1, z: 3 }))).toBe(-1);
    expect(stepAsideSide(WALKER, passer({ x: -1, z: 3 }))).toBe(1);
    expect(stepAsideSide(WALKER, passer({ x: 0, z: 3 }))).toBe(-1);
  });
});
