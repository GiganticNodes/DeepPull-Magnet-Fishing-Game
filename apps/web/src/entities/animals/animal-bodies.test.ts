import { describe, expect, it } from 'vitest';

import {
  STOPPING_MASS,
  carReaction,
  circleContact,
  createBody,
  insideCar,
  partBodies,
  resistanceOf,
  resolveWalker,
  syncBody,
  type AnimalBody,
  type CarBox,
} from './animal-bodies.ts';
import { SPECIES_TRAITS, type AnimalSpecies } from './species.ts';

const WALKER_RADIUS = 0.3;

function bodyOf(species: AnimalSpecies, x: number, z: number, heading = 0): AnimalBody {
  const body = createBody();
  syncBody(body, { x, z, heading }, SPECIES_TRAITS[species]);
  body.active = true;
  return body;
}

/** Walks a walker straight along +Z at `speed` for `seconds`, against the bodies. */
function walk(bodies: AnimalBody[], speed: number, seconds: number, startZ = -2) {
  const step = 1 / 60;
  const at = { x: 0, z: startZ };
  for (let t = 0; t < seconds; t += step) {
    const move = { x: 0, z: speed * step };
    resolveWalker(bodies, at.x, at.z, move, WALKER_RADIUS);
    at.x += move.x;
    at.z += move.z;
  }
  return at;
}

describe('resistanceOf', () => {
  it('lets light animals be shoved and stops the walk at heavy ones', () => {
    const chicken = resistanceOf(SPECIES_TRAITS.chicken.mass);
    const dog = resistanceOf(SPECIES_TRAITS.dog.mass);
    expect(chicken).toBeGreaterThan(0.1);
    expect(chicken).toBeLessThan(0.25);
    expect(dog).toBeGreaterThan(chicken);
    expect(dog).toBeLessThan(1);
    expect(resistanceOf(SPECIES_TRAITS.deer.mass)).toBe(1);
    expect(resistanceOf(SPECIES_TRAITS['water-buffalo'].mass)).toBe(1);
    expect(resistanceOf(STOPPING_MASS - 1)).toBeLessThan(1);
  });
});

describe('resolveWalker', () => {
  it('never lets the walker pass through an animal and shoves a chicken ahead', () => {
    const chicken = bodyOf('chicken', 0, 0, Math.PI / 2);
    const at = walk([chicken], 3.8, 1);
    // The chicken moved along with the walk; the two never overlap.
    expect(chicken.z).toBeGreaterThan(1);
    const contact = circleContact(chicken, at.x, at.z, WALKER_RADIUS, {
      nx: 0,
      nz: 0,
      overlap: 0,
    });
    expect(contact.overlap).toBeLessThan(1e-6);
    expect(at.z).toBeLessThan(chicken.z);
    // The queued shove equals the way the body moved.
    expect(chicken.shoveZ).toBeCloseTo(chicken.z, 6);
    expect(chicken.bumped).toBe(true);
    expect(chicken.bumpZ).toBeLessThan(chicken.z);
  });

  it('slows the walk more for a dog than for a chicken', () => {
    const chicken = walk([bodyOf('chicken', 0, 0)], 3.8, 1);
    const dog = walk([bodyOf('dog', 0, 0)], 3.8, 1);
    const free = walk([], 3.8, 1);
    expect(chicken.z).toBeLessThan(free.z);
    expect(dog.z).toBeLessThan(chicken.z);
  });

  it('stops the walk at a heavy animal, which does not move', () => {
    const buffalo = bodyOf('water-buffalo', 0, 0, Math.PI / 2);
    const at = walk([buffalo], 3.8, 1);
    expect(buffalo.z).toBe(0);
    expect(buffalo.shoveZ).toBe(0);
    // Against its flank: half its body width plus the walker's radius away.
    expect(at.z).toBeCloseTo(-(SPECIES_TRAITS['water-buffalo'].bodyRadius + WALKER_RADIUS), 3);
  });

  it('stops the walk at a blocked animal and does not jitter', () => {
    const chicken = bodyOf('chicken', 0, 0);
    chicken.blocked = true;
    const positions: number[] = [];
    const step = 1 / 60;
    let z = -1;
    for (let frame = 0; frame < 30; frame += 1) {
      const move = { x: 0, z: 3.8 * step };
      resolveWalker([chicken], 0, z, move, WALKER_RADIUS);
      z += move.z;
      positions.push(z);
    }
    const rest = positions.slice(-10);
    expect(Math.max(...rest) - Math.min(...rest)).toBeLessThan(1e-9);
    expect(chicken.z).toBe(0);
    expect(chicken.touched).toBe(true);
  });

  it('slides the walker past an animal it only grazes', () => {
    const chicken = bodyOf('chicken', 0.35, 0);
    const at = walk([chicken], 1.6, 2);
    expect(at.z).toBeGreaterThan(1);
    expect(Math.abs(at.x)).toBeLessThan(0.1);
  });

  it('ignores inactive bodies and notes no bump for a walker that stands still', () => {
    const hidden = bodyOf('dog', 0, 0);
    hidden.active = false;
    expect(walk([hidden], 3.8, 1).z).toBeGreaterThan(1.5);
    const near = bodyOf('dog', 0, 0.3);
    const move = { x: 0, z: 0 };
    resolveWalker([near], 0, 0, move, WALKER_RADIUS);
    expect(near.bumped).toBe(false);
  });
});

describe('partBodies', () => {
  it('parts two overlapping animals by mass, and leaves apart ones alone', () => {
    const dog = bodyOf('dog', 0, 0, Math.PI / 2);
    const chicken = bodyOf('chicken', 0, 0.2, Math.PI / 2);
    const out = { x: 0, z: 0 };
    const share = partBodies(dog, chicken, out);
    expect(share).toBeGreaterThan(0.9);
    // The dog would move away from the chicken (toward -Z); the chicken takes most of it.
    expect(out.z).toBeLessThan(0);
    const overlap = Math.abs(out.z);
    expect(overlap).toBeCloseTo(dog.radius + chicken.radius - 0.2, 6);
    expect(partBodies(dog, bodyOf('chicken', 0, 2), out)).toBe(-1);
  });
});

describe('carReaction', () => {
  const car: CarBox = { x: 0, z: 0, heading: 0, halfWidth: 0.85, halfLength: 1.95, speed: 15 };

  it('sends an animal in the lane ahead out of it, to the side it already is on', () => {
    const reaction = carReaction(car, 0.3, 12, 0.2, 0.3);
    expect(reaction.kind).toBe('dodge');
    if (reaction.kind !== 'dodge') return;
    expect(reaction.x).toBeGreaterThan(0.99);
    expect(reaction.z).toBeCloseTo(0, 6);
    // Far enough that its body clears the hull.
    expect(0.3 + reaction.meters).toBeGreaterThan(car.halfWidth + 0.3);
  });

  it('ignores animals beside the lane, behind, too far ahead, or a slow vehicle', () => {
    expect(carReaction(car, 4, 8, 0.2, 0.3).kind).toBe('none');
    expect(carReaction(car, 0, -6, 0.2, 0.3).kind).toBe('none');
    expect(carReaction(car, 0, 40, 0.2, 0.3).kind).toBe('none');
    expect(carReaction({ ...car, speed: 1 }, 0, 4, 0.2, 0.3).kind).toBe('none');
    // Reversing, the lane is behind.
    expect(carReaction({ ...car, speed: -4 }, 0, -6, 0.2, 0.3).kind).toBe('dodge');
  });

  it('knocks an animal the hull reached out to the nearer side', () => {
    const reaction = carReaction(car, -0.5, 1.5, 0.2, 0.4);
    expect(reaction.kind).toBe('knock');
    if (reaction.kind !== 'knock') return;
    expect(reaction.x).toBeLessThan(0);
    const after = -0.5 + reaction.x;
    expect(insideCar(car, after, 1.5, 0.2)).toBe(false);
    const other = -0.5 + reaction.altX;
    expect(other).toBeGreaterThan(0);
    expect(insideCar(car, other, 1.5, 0.2)).toBe(false);
  });

  it('never knocks an animal that stands beside a parked vehicle, where its ground lets it', () => {
    const parked = { ...car, speed: 0 };
    // Its body just clear of the side: the ground probe allows it, and so does the hull.
    expect(insideCar(parked, car.halfWidth + 0.25, 1, 0.2)).toBe(false);
    expect(carReaction(parked, car.halfWidth + 0.25, 1, 0.2, 0.5).kind).toBe('none');
    expect(carReaction(parked, car.halfWidth + 0.1, 1, 0.2, 0.5).kind).toBe('knock');
  });

  it('follows the heading of the vehicle', () => {
    const east = { ...car, heading: Math.PI / 2 };
    expect(carReaction(east, 10, 0.2, 0.2, 0.3).kind).toBe('dodge');
    expect(carReaction(east, 0.2, 10, 0.2, 0.3).kind).toBe('none');
    expect(insideCar(east, 1.8, 0, 0)).toBe(true);
    expect(insideCar(east, 0, 1.8, 0)).toBe(false);
  });
});
