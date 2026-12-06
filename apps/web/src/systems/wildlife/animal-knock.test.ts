import { describe, expect, it } from 'vitest';

import {
  boltAfterKnock,
  createAnimal,
  LIMP_SHARE,
  stepAnimal,
  type BrainInput,
  type GroundProbe,
} from '../../entities/animals/animal-brain.ts';
import { SPECIES_TRAITS, clipOf, type AnimalSpecies } from '../../entities/animals/species.ts';
import {
  ANIMAL_RESTITUTION,
  BRACE_FACTOR,
  CRY_DELAY_SECONDS,
  HEAVY_MASS,
  KNOCK_CRY,
  KNOCK_DONE,
  KNOCK_LAND,
  KNOCK_PROFILES,
  KNOCK_STEP,
  KNOCK_UP,
  KnockPool,
  MAX_KNOCKS,
  MAX_LAUNCH_SPEED,
  STUN_MAX_SECONDS,
  STUN_MIN_SECONDS,
  aimThrow,
  centerLift,
  createCarHit,
  createHitOutcome,
  createKnock,
  knockClip,
  lyingRoll,
  resolveHit,
  startKnock,
  stepKnock,
  stunSeconds,
  tumbleSpeed,
  type HitOutcome,
  type Knock,
  type KnockPhase,
} from './animal-knock.ts';

const KMH = 1 / 3.6;
const CAR_MASS = 1100;
const FLAT: GroundProbe = () => 0;

/** A head on hit by a vehicle driving along +Z at `kmh`, the animal standing still. */
function headOn(species: AnimalSpecies, kmh: number, carMass = CAR_MASS): HitOutcome {
  const hit = createCarHit();
  hit.carVz = kmh * KMH;
  hit.carMass = carMass;
  hit.nx = 0;
  hit.nz = 1;
  // Thrown a little out of the lane to the right (+X), as the frame loop does.
  const aside = Math.hypot(0.5, 1);
  hit.throwX = 0.5 / aside;
  hit.throwZ = 1 / aside;
  hit.asideX = 1;
  hit.asideZ = 0;
  return resolveHit(KNOCK_PROFILES[species], hit, createHitOutcome());
}

interface Run {
  readonly knock: Knock;
  readonly phases: KnockPhase[];
  /** Every event fired, in order, one entry per bit. */
  readonly events: number[];
  /** The highest the feet rose over the ground. */
  peak: number;
  /** The lowest the feet were relative to the ground under them (never below 0). */
  lowest: number;
}

/** Runs a knock to its end at 60 frames a second (or `frame` seconds). */
function run(
  species: AnimalSpecies,
  outcome: HitOutcome,
  ground: GroundProbe = FLAT,
  frame = 1 / 60,
): Run {
  const knock = createKnock();
  // Hit where it stands, on the ground.
  const start = { x: 0, y: ground(0, 0) ?? 0, z: 0, heading: 0 };
  startKnock(knock, 0, outcome, start, 0, -3, () => 0.25);
  const result: Run = { knock, phases: [knock.phase], events: [], peak: 0, lowest: Infinity };
  for (let frameIndex = 0; frameIndex < 60 * 20; frameIndex += 1) {
    const events = stepKnock(knock, KNOCK_PROFILES[species], frame, ground);
    for (const bit of [KNOCK_CRY, KNOCK_LAND, KNOCK_UP, KNOCK_DONE]) {
      if ((events & bit) !== 0) result.events.push(bit);
    }
    if (result.phases.at(-1) !== knock.phase) result.phases.push(knock.phase);
    const floor = ground(knock.x, knock.z) ?? knock.floor;
    result.peak = Math.max(result.peak, knock.y - floor);
    result.lowest = Math.min(result.lowest, knock.y - floor);
    if ((events & KNOCK_DONE) !== 0) break;
  }
  return result;
}

describe('the impulse of a vehicle hit', () => {
  it('grows with the speed of the vehicle', () => {
    const slow = headOn('dog', 15);
    const fast = headOn('dog', 40);
    expect(fast.impulse).toBeGreaterThan(slow.impulse * 2);
    expect(fast.closing).toBeCloseTo(40 * KMH, 6);
  });

  it('follows the momentum exchange of the two masses', () => {
    const outcome = headOn('chicken', 30);
    const m = KNOCK_PROFILES.chicken.mass;
    const v = 30 * KMH;
    const expected = ((1 + ANIMAL_RESTITUTION) * m * CAR_MASS * v) / (m + CAR_MASS);
    expect(outcome.impulse).toBeCloseTo(expected, 6);
    // The vehicle loses exactly the momentum the animal took, against the normal.
    expect(outcome.carDvZ * CAR_MASS).toBeCloseTo(-outcome.impulse, 6);
    expect(outcome.carDvX).toBeCloseTo(0, 9);
  });

  it('throws a light animal faster than a heavier one, and a heavier vehicle throws harder', () => {
    const chicken = headOn('chicken', 20);
    const deer = headOn('deer', 30);
    const dog = headOn('dog', 20);
    expect(chicken.launch).toBeGreaterThan(dog.launch);
    const truck = headOn('deer', 30, 8500);
    expect(truck.launch).toBeGreaterThan(deer.launch);
    // A heavier animal takes a larger impulse from the same hit.
    expect(dog.impulse).toBeGreaterThan(chicken.impulse * 5);
  });

  it('knocks an animal farther the faster the vehicle', () => {
    for (const species of ['chicken', 'cat', 'dog'] as const) {
      const near = run(species, headOn(species, 18)).knock;
      const far = run(species, headOn(species, 40)).knock;
      expect(Math.hypot(far.x, far.z), species).toBeGreaterThan(Math.hypot(near.x, near.z) * 1.4);
    }
  });

  it('throws a hit animal clear of the bumper, never under the hood', () => {
    // Bumper hits across the whole front of a car (half width 0.85 m) at town and road speeds.
    const halfWidth = 0.85;
    for (const species of ['chicken', 'cat', 'dog', 'deer'] as const) {
      const radius = 0.2;
      for (const kmh of [20, 40, 70]) {
        for (const across of [0, 0.25, 0.5, 0.75, 1]) {
          const hit = createCarHit();
          hit.carVz = kmh * KMH;
          hit.carMass = CAR_MASS;
          hit.asideX = 1;
          aimThrow(hit, across);
          const outcome = resolveHit(KNOCK_PROFILES[species], hit, createHitOutcome());
          if (outcome.kind !== 'tumble') continue;
          // Seen from the car: how far the hull runs into it before it is out to the side.
          const lag = hit.carVz - outcome.vz;
          const exit = (halfWidth + radius - across * halfWidth) / outcome.vx;
          expect(Math.max(0, lag) * exit, `${species} ${kmh} ${across}`).toBeLessThan(0.12);
        }
      }
    }
  });

  it('bounds the throw of a runaway vehicle', () => {
    const outcome = headOn('chicken', 300);
    expect(outcome.launch).toBeLessThanOrEqual(MAX_LAUNCH_SPEED);
  });

  it('is nothing for a touch', () => {
    expect(headOn('dog', 0.5).kind).toBe('none');
    const hit = createCarHit();
    hit.carVz = 10;
    hit.carMass = CAR_MASS;
    hit.nx = 1;
    hit.nz = 0;
    // A vehicle sliding past along the animal's side closes on it at 0.
    expect(resolveHit(KNOCK_PROFILES.dog, hit, createHitOutcome()).kind).toBe('none');
  });
});

describe('stagger or tumble', () => {
  it('only staggers a light animal at a low speed bump, and tumbles it at speed', () => {
    for (const species of ['chicken', 'cat', 'dog', 'duck', 'macaque'] as const) {
      expect(headOn(species, 5).kind, species).toBe('stagger');
      expect(headOn(species, 30).kind, species).toBe('tumble');
    }
  });

  it('knocks a cat and a chicken over at 15 km/h, and a dog only just', () => {
    expect(headOn('chicken', 15).kind).toBe('tumble');
    expect(headOn('cat', 15).kind).toBe('tumble');
    expect(headOn('dog', 15).kind).toBe('tumble');
    expect(headOn('dog', 12).kind).toBe('stagger');
  });

  it('asks more of a heavier animal to tumble', () => {
    expect(tumbleSpeed(22)).toBeGreaterThan(tumbleSpeed(4));
    expect(tumbleSpeed(70)).toBeGreaterThan(tumbleSpeed(22));
  });

  it('keeps a staggering animal on the ground, a short step aside, and ends quickly', () => {
    const result = run('chicken', headOn('chicken', 5));
    expect(result.peak).toBe(0);
    expect(result.knock.x).toBeGreaterThan(0.05);
    expect(Math.hypot(result.knock.x, result.knock.z)).toBeLessThanOrEqual(0.6 + 1e-6);
    expect(result.phases).toEqual(['stagger']);
    expect(result.events).toEqual([KNOCK_CRY, KNOCK_DONE]);
    expect(result.knock.roll).toBe(0);
  });

  it('throws a tumbling animal up, spinning, and lays it on its side', () => {
    const result = run('dog', headOn('dog', 40));
    expect(result.peak).toBeGreaterThan(0.4);
    expect(result.phases).toEqual(['airborne', 'tumbling', 'stunned', 'recovering']);
    // Standing again at the end.
    expect(result.knock.roll).toBe(0);
  });
});

describe('heavy animals', () => {
  it('never lift a buffalo, which barely moves, and the vehicle takes the hit', () => {
    expect(KNOCK_PROFILES['water-buffalo'].mass).toBeGreaterThanOrEqual(HEAVY_MASS);
    for (const kmh of [10, 40, 90]) {
      const outcome = headOn('water-buffalo', kmh);
      expect(outcome.kind).toBe('brace');
      expect(outcome.vy).toBe(0);
      const result = run('water-buffalo', outcome);
      expect(result.peak).toBe(0);
      expect(Math.hypot(result.knock.x, result.knock.z)).toBeLessThanOrEqual(0.35 + 1e-6);
    }
    const hard = headOn('water-buffalo', 40);
    const mass = KNOCK_PROFILES['water-buffalo'].mass * BRACE_FACTOR;
    const lost = -hard.carDvZ;
    expect(lost).toBeCloseTo(((1 + 0.25) * mass * 40 * KMH) / (mass + CAR_MASS), 6);
    // The car loses most of its speed, as against a post.
    expect(lost).toBeGreaterThan(40 * KMH * 0.6);
  });

  it('keeps a deer on its feet at a low speed, the car feeling the bump', () => {
    const slow = headOn('deer', 12);
    expect(slow.kind).toBe('stagger');
    expect(-slow.carDvZ).toBeGreaterThan(0.3);
    expect(run('deer', slow).peak).toBe(0);
    expect(headOn('deer', 45).kind).toBe('tumble');
  });
});

describe('the ground', () => {
  /** Rolling hills, and a wall (a building) from x = 3. */
  const hills: GroundProbe = (x, z) =>
    x >= 3 ? undefined : 0.4 * Math.sin(x * 1.3) + 0.3 * Math.cos(z * 0.9);

  it('never ends a step below the terrain, at any frame rate', () => {
    for (const species of ['chicken', 'cat', 'dog', 'deer'] as const) {
      for (const frame of [1 / 144, 1 / 60, 1 / 24, 0.1]) {
        const result = run(species, headOn(species, 45), hills, frame);
        expect(result.lowest, `${species} at ${frame}`).toBeGreaterThanOrEqual(-1e-9);
        // The ground under its final place holds it exactly.
        expect(result.knock.y).toBeCloseTo(hills(result.knock.x, result.knock.z) ?? NaN, 9);
      }
    }
  });

  it('bounces off a wall instead of passing into it', () => {
    const result = run('dog', headOn('dog', 45), hills);
    expect(result.knock.x).toBeLessThan(3);
  });

  it('falls off a ledge it rolls over and lands on the ground below', () => {
    const ledge: GroundProbe = (_x, z) => (z > 4 ? -1.5 : 0);
    const result = run('cat', headOn('cat', 35), ledge);
    expect(result.knock.z).toBeGreaterThan(4);
    expect(result.knock.y).toBeCloseTo(-1.5, 9);
    expect(result.lowest).toBeGreaterThanOrEqual(-1e-9);
  });
});

describe('getting up and running away', () => {
  it('lies stunned longer after a harder throw, within bounds', () => {
    expect(stunSeconds(0)).toBe(STUN_MIN_SECONDS);
    expect(stunSeconds(6)).toBeGreaterThan(stunSeconds(3));
    expect(stunSeconds(100)).toBe(STUN_MAX_SECONDS);
  });

  it('goes through the phases in order and then flees from the vehicle', () => {
    const outcome = headOn('dog', 40);
    const knock = createKnock();
    startKnock(knock, 3, outcome, { x: 0, y: 0, z: 0, heading: 0 }, 0, -3, () => 0.6);
    const seen: KnockPhase[] = [knock.phase];
    let stunnedFor = 0;
    let done = false;
    for (let frame = 0; frame < 1200 && !done; frame += 1) {
      const events = stepKnock(knock, KNOCK_PROFILES.dog, 1 / 60, FLAT);
      if (knock.phase === 'stunned') stunnedFor += 1 / 60;
      if (seen.at(-1) !== knock.phase) seen.push(knock.phase);
      done = (events & KNOCK_DONE) !== 0;
    }
    expect(done).toBe(true);
    expect(seen).toEqual(['airborne', 'tumbling', 'stunned', 'recovering']);
    expect(stunnedFor).toBeCloseTo(knock.stun, 1);
    expect(Math.abs(lyingRoll(1.4))).toBeCloseTo(Math.PI / 2, 9);
    // Stepping after the end changes nothing.
    const x = knock.x;
    expect(stepKnock(knock, KNOCK_PROFILES.dog, 1, FLAT)).toBe(0);
    expect(knock.x).toBe(x);

    // Up again, it runs away from the vehicle, limping after so hard a hit.
    expect(knock.limp).toBe(true);
    const traits = SPECIES_TRAITS.dog;
    const state = createAnimal(0, 0, 30, knock.x, knock.y, knock.z, knock.heading);
    boltAfterKnock(state, traits, knock.fromX, knock.fromZ, knock.limp);
    expect(state.mode).toBe('flee');
    expect(state.flightSpeed).toBeCloseTo(traits.fleeSpeed * LIMP_SHARE, 9);
    expect(clipOf(state.mode, 'dog', state.flightSpeed)).toBe('walk');
    const awayX = state.targetX - state.x;
    const awayZ = state.targetZ - state.z;
    expect(awayX * (state.x - knock.fromX) + awayZ * (state.z - knock.fromZ)).toBeGreaterThan(0);

    // After a while it calms down and goes on as before.
    const input: BrainInput = { delta: 1 / 30, random: () => 0.5, threats: [], ground: FLAT };
    let calm = false;
    for (let frame = 0; frame < 30 * 30 && !calm; frame += 1) {
      stepAnimal(state, traits, input);
      calm = state.mode !== 'flee';
    }
    expect(calm).toBe(true);
    expect(state.panic).toBe(0);
  });

  it('runs at full pace after a light knock', () => {
    const knock = run('dog', headOn('dog', 16)).knock;
    expect(knock.limp).toBe(false);
    const traits = SPECIES_TRAITS.dog;
    const state = createAnimal(0, 0, 30, knock.x, 0, knock.z, 0);
    boltAfterKnock(state, traits, 0, -3, knock.limp);
    expect(state.flightSpeed).toBe(traits.fleeSpeed);
    expect(clipOf(state.mode, 'dog', state.flightSpeed)).toBe('flee');
  });

  it('runs straight away from the vehicle, or aside where a wall stands in the way', () => {
    const traits = SPECIES_TRAITS.chicken;
    // Far from home: the flight is not bent back toward it through the vehicle.
    const free = createAnimal(-40, -40, 6, 10, 0, 0, 0);
    boltAfterKnock(free, traits, 8, 0, false, FLAT);
    expect(free.mode).toBe('flee');
    expect(free.targetX - free.x).toBeGreaterThan(5);
    expect(Math.abs(free.targetZ - free.z)).toBeLessThan(1e-9);
    // A wall straight away (x > 10.5): it turns aside instead of standing there.
    const walled: GroundProbe = (x) => (x > 10.5 ? undefined : 0);
    const boxed = createAnimal(-40, -40, 6, 10, 0, 0, 0);
    boltAfterKnock(boxed, traits, 8, 0, false, walled);
    const dx = boxed.targetX - boxed.x;
    const dz = boxed.targetZ - boxed.z;
    expect(walled(boxed.x + dx / Math.hypot(dx, dz), boxed.z + dz / Math.hypot(dx, dz))).toBe(0);
    expect(Math.abs(dz)).toBeGreaterThan(1);
  });

  it('plays the reaction clips by phase', () => {
    const clip = { clip: '', rate: 0 };
    expect(knockClip('airborne', 'dog', clip).clip).toBe('flee');
    expect(knockClip('tumbling', 'chicken', clip).clip).toBe('walk');
    expect(knockClip('stunned', 'cat', clip)).toEqual({ clip: 'idle', rate: 0.35 });
    expect(knockClip('recovering', 'deer', clip).clip).toBe('idle');
  });

  it('lifts the body center from its standing height to its half thickness lying down', () => {
    const profile = KNOCK_PROFILES.dog;
    expect(centerLift(profile, 0)).toBeCloseTo(profile.centerHeight, 9);
    expect(centerLift(profile, Math.PI / 2)).toBeCloseTo(profile.sideHalfWidth, 9);
  });
});

describe('the sound events of a knock', () => {
  it('fire once per phase: the cry while airborne, one landing, up, done', () => {
    for (const species of ['chicken', 'cat', 'dog', 'deer'] as const) {
      const result = run(species, headOn(species, 45));
      expect(result.events, species).toEqual([KNOCK_CRY, KNOCK_LAND, KNOCK_UP, KNOCK_DONE]);
    }
  });

  it('cries a moment after the contact, in the air', () => {
    const knock = createKnock();
    startKnock(knock, 0, headOn('dog', 40), { x: 0, y: 0, z: 0, heading: 0 }, 0, 0, () => 0);
    let events = 0;
    let at = 0;
    while ((events & KNOCK_CRY) === 0 && at < 1) {
      events |= stepKnock(knock, KNOCK_PROFILES.dog, KNOCK_STEP, FLAT);
      at += KNOCK_STEP;
    }
    expect(at).toBeGreaterThanOrEqual(CRY_DELAY_SECONDS - 1e-9);
    expect(knock.phase).toBe('airborne');
    expect(knock.y).toBeGreaterThan(0);
  });

  it('records the speed of the first landing only, though it bounces', () => {
    const result = run('chicken', headOn('chicken', 60));
    expect(result.knock.landSpeed).toBeGreaterThan(2);
    expect(result.events.filter((event) => event === KNOCK_LAND)).toHaveLength(1);
  });
});

describe('the pool of knocked animals', () => {
  it('holds a few at most, and frees them again', () => {
    const pool = new KnockPool();
    const outcome = headOn('cat', 30);
    for (let slot = 0; slot < MAX_KNOCKS; slot += 1) {
      const knock = pool.claim(slot);
      expect(knock).toBeDefined();
      if (knock !== undefined)
        startKnock(knock, slot, outcome, { x: 0, y: 0, z: 0, heading: 0 }, 0, 0, Math.random);
    }
    expect(pool.count).toBe(MAX_KNOCKS);
    expect(pool.claim(99)).toBeUndefined();
    expect(pool.of(2)?.slot).toBe(2);
    pool.releaseSlot(2);
    expect(pool.of(2)).toBeUndefined();
    expect(pool.claim(99)).toBeDefined();
  });
});
