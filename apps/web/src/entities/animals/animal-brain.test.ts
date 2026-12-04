import { describe, expect, it } from 'vitest';

import {
  PANIC_SECONDS,
  STARTLE_SECONDS,
  createAnimal,
  dodgeAnimal,
  hopHeight,
  nearestThreat,
  shoveAnimal,
  startleAnimal,
  stepAnimal,
  wrapAngle,
  type BrainInput,
  type Threat,
} from './animal-brain.ts';
import { seededRandom } from './habitats.ts';
import { SPECIES_TRAITS, clipOf, clipRate } from './species.ts';

const FLAT = (): number => 0;

function input(overrides: Partial<BrainInput> = {}): BrainInput {
  return { delta: 0.1, random: seededRandom(7), threats: [], ground: FLAT, ...overrides };
}

describe('wrapAngle', () => {
  it('keeps angles within (-PI, PI]', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI * 1.5)).toBeCloseTo(Math.PI / 2);
    expect(wrapAngle(0.5)).toBeCloseTo(0.5);
  });
});

describe('nearestThreat', () => {
  it('finds the closest threat within its reach and ignores the rest', () => {
    const threats: Threat[] = [
      { x: 10, z: 0, reach: 5 },
      { x: 3, z: 0, reach: 4 },
      { x: 1, z: 0, reach: 0 },
    ];
    expect(nearestThreat({ x: 0, z: 0 }, threats)).toBe(threats[1]);
    expect(nearestThreat({ x: 0, z: 0 }, [{ x: 10, z: 0, reach: 5 }])).toBeUndefined();
  });
});

describe('stepAnimal', () => {
  it('wanders within its home and never leaves the ground it is given', () => {
    const traits = SPECIES_TRAITS.dog;
    const animal = createAnimal(0, 0, 8, 0, 0, 0, 0);
    const random = seededRandom(3);
    // Ground is a disc of 10 meters: a wider home than that would be a wall.
    const ground = (x: number, z: number): number | undefined =>
      Math.hypot(x, z) < 10 ? 0 : undefined;
    let walked = 0;
    for (let frame = 0; frame < 6_000; frame += 1) {
      const before = { x: animal.x, z: animal.z };
      stepAnimal(animal, traits, { delta: 0.05, random, threats: [], ground });
      walked += Math.hypot(animal.x - before.x, animal.z - before.z);
      expect(Math.hypot(animal.x, animal.z)).toBeLessThan(10);
    }
    expect(walked).toBeGreaterThan(20);
  });

  it('flees away from a close player and calms down once safe', () => {
    const traits = SPECIES_TRAITS.deer;
    const animal = createAnimal(0, 0, 30, 0, 0, 0, 0);
    const threat: Threat = { x: 0, z: -4, reach: traits.walkerReach };
    stepAnimal(animal, traits, input({ threats: [threat] }));
    expect(animal.mode).toBe('flee');
    for (let frame = 0; frame < 200; frame += 1) {
      stepAnimal(animal, traits, input({ threats: [threat] }));
    }
    // It ran away from the threat, to the +Z side.
    expect(animal.z).toBeGreaterThan(traits.walkerReach);
    expect(animal.mode).not.toBe('flee');
  });

  it('turns aside when its flight is blocked instead of freezing', () => {
    const traits = SPECIES_TRAITS.dog;
    const animal = createAnimal(0, 0, 30, 0, 0, 0, 0);
    // A wall just past z = 1: the way straight away from the threat is closed.
    const ground = (_x: number, z: number): number | undefined => (z < 1 ? 0 : undefined);
    const threat: Threat = { x: 0, z: -1, reach: traits.walkerReach };
    const random = seededRandom(11);
    for (let frame = 0; frame < 100; frame += 1) {
      stepAnimal(animal, traits, { delta: 0.05, random, threats: [threat], ground });
    }
    expect(Math.hypot(animal.x - threat.x, animal.z - threat.z)).toBeGreaterThan(2);
  });

  it('never flees for a species that does not (the chicken, the eagle)', () => {
    for (const species of ['chicken', 'eagle'] as const) {
      const animal = createAnimal(0, 0, 5, 0, 0, 0, 0);
      stepAnimal(animal, SPECIES_TRAITS[species], input({ threats: [{ x: 0, z: 1, reach: 20 }] }));
      expect(animal.mode).not.toBe('flee');
    }
  });

  it('keeps the eagle perched', () => {
    const animal = createAnimal(0, 0, 5, 2, 3, 4, 1);
    const random = seededRandom(5);
    for (let frame = 0; frame < 2_000; frame += 1) {
      stepAnimal(animal, SPECIES_TRAITS.eagle, { delta: 0.1, random, threats: [], ground: FLAT });
    }
    expect([animal.x, animal.y, animal.z, animal.heading]).toEqual([2, 3, 4, 1]);
  });

  it('lets the chicken peck between walks', () => {
    const animal = createAnimal(0, 0, 5, 0, 0, 0, 0);
    const random = seededRandom(9);
    const modes = new Set<string>();
    for (let frame = 0; frame < 3_000; frame += 1) {
      stepAnimal(animal, SPECIES_TRAITS.chicken, { delta: 0.1, random, threats: [], ground: FLAT });
      modes.add(animal.mode);
    }
    expect(modes).toEqual(new Set(['idle', 'walk', 'peck']));
  });

  it('follows the height of the ground', () => {
    const animal = createAnimal(0, 0, 8, 0, 0, 0, 0);
    const random = seededRandom(2);
    const ground = (x: number): number => x * 0.1;
    for (let frame = 0; frame < 2_000; frame += 1) {
      stepAnimal(animal, SPECIES_TRAITS.cat, { delta: 0.05, random, threats: [], ground });
    }
    expect(animal.y).toBeCloseTo(animal.x * 0.1);
  });
});

describe('shoveAnimal', () => {
  it('moves the whole way on open ground', () => {
    const animal = createAnimal(0, 0, 5, 0, 0, 0, 0);
    expect(shoveAnimal(animal, 0.3, 0.4, { ground: FLAT })).toBe(1);
    expect(animal.x).toBeCloseTo(0.3);
    expect(animal.z).toBeCloseTo(0.4);
  });

  it('slides along a wall and never passes it, the body edge included', () => {
    // A wall at z = 1; the body reaches 0.3 m ahead of its center.
    const ground = (_x: number, z: number): number | undefined => (z < 1 ? 0 : undefined);
    const animal = createAnimal(0, 0, 5, 0, 0, 0.6, 0);
    const moved = shoveAnimal(animal, 0.3, 0.3, { ground, reach: 0.3 });
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(1);
    expect(animal.x).toBeCloseTo(0.3);
    expect(animal.z).toBeCloseTo(0.6);
    // Straight into the wall: it holds, which stops the walk that pushes it.
    expect(shoveAnimal(animal, 0, 0.3, { ground, reach: 0.3 })).toBe(0);
    expect(animal.z).toBeCloseTo(0.6);
  });

  it('follows the ground height and keeps off water', () => {
    const ground = (x: number): number | undefined => (x < 2 ? x * 0.1 : undefined);
    const animal = createAnimal(0, 0, 5, 1, 0.1, 0, 0);
    shoveAnimal(animal, 0.5, 0, { ground });
    expect(animal.y).toBeCloseTo(0.15);
    expect(shoveAnimal(animal, 1, 0, { ground })).toBe(0);
    expect(animal.x).toBeCloseTo(1.5);
  });
});

describe('startleAnimal', () => {
  it('makes a bumped chicken hop and scatter away, then calm down', () => {
    const traits = SPECIES_TRAITS.chicken;
    const animal = createAnimal(0, 0, 8, 0, 0, 0, 0);
    expect(startleAnimal(animal, traits, 0, -0.5, seededRandom(4))).toBe(true);
    expect(animal.mode).toBe('flee');
    expect(animal.flightSpeed).toBe(traits.bumpSpeed);
    expect(animal.startle).toBe(STARTLE_SECONDS);
    expect(animal.panic).toBe(PANIC_SECONDS);
    // Mid-hop a second bump changes nothing.
    expect(startleAnimal(animal, traits, 0, -0.5, seededRandom(4))).toBe(false);
    let highest = 0;
    for (let frame = 0; frame < 40; frame += 1) {
      stepAnimal(animal, traits, input({ delta: 0.05 }));
      highest = Math.max(highest, hopHeight(animal, traits));
    }
    expect(highest).toBeGreaterThan(traits.hopMeters * 0.9);
    expect(hopHeight(animal, traits)).toBe(0);
    // Away from the bump, on the far side.
    expect(animal.z).toBeGreaterThan(1.5);
    for (let frame = 0; frame < 100; frame += 1) {
      stepAnimal(animal, traits, input({ delta: 0.05 }));
    }
    expect(animal.mode).not.toBe('flee');
    expect(animal.panic).toBe(0);
  });

  it('makes a dog jump back and run off at its flight speed', () => {
    const traits = SPECIES_TRAITS.dog;
    const animal = createAnimal(0, 0, 20, 0, 0, 0, 0);
    startleAnimal(animal, traits, 0.4, 0, seededRandom(2));
    expect(animal.flightSpeed).toBe(traits.fleeSpeed);
    for (let frame = 0; frame < 20; frame += 1) {
      stepAnimal(animal, traits, input({ delta: 0.05 }));
    }
    expect(animal.x).toBeLessThan(-1.5);
  });

  it('only makes the perched eagle flinch', () => {
    const traits = SPECIES_TRAITS.eagle;
    const animal = createAnimal(0, 0, 5, 2, 3, 4, 1);
    expect(startleAnimal(animal, traits, 2, 3.5, seededRandom(1))).toBe(true);
    expect(animal.mode).toBe('idle');
    stepAnimal(animal, traits, input({ delta: 0.1 }));
    expect([animal.x, animal.z]).toEqual([2, 4]);
  });
});

describe('dodgeAnimal', () => {
  it('sends the animal sideways out of a lane, once per panic', () => {
    const traits = SPECIES_TRAITS.chicken;
    const animal = createAnimal(0, 0, 8, 0, 0, 0, 0);
    expect(dodgeAnimal(animal, traits, 1, 0, 3)).toBe(true);
    expect([animal.targetX, animal.targetZ]).toEqual([3, 0]);
    expect(dodgeAnimal(animal, traits, -1, 0, 3)).toBe(false);
    for (let frame = 0; frame < 30; frame += 1) {
      stepAnimal(animal, traits, input({ delta: 0.05 }));
    }
    expect(animal.x).toBeGreaterThan(1.5);
    expect(dodgeAnimal(createAnimal(0, 0, 5, 0, 0, 0, 0), SPECIES_TRAITS.eagle, 1, 0, 3)).toBe(
      false,
    );
  });
});

describe('clipRate', () => {
  it('hurries the chicken walk through a flight and leaves other clips at their pace', () => {
    const traits = SPECIES_TRAITS.chicken;
    const flight = { mode: 'flee' as const, flightSpeed: traits.bumpSpeed };
    expect(clipOf('flee', 'chicken')).toBe('walk');
    expect(clipRate(flight, traits, 'walk')).toBeGreaterThan(2);
    expect(clipRate(flight, traits, 'walk')).toBeLessThanOrEqual(3);
    expect(clipRate({ mode: 'walk', flightSpeed: 0 }, traits, 'walk')).toBe(1);
    expect(clipRate({ mode: 'flee', flightSpeed: 4.5 }, SPECIES_TRAITS.dog, 'flee')).toBe(1);
  });
});
