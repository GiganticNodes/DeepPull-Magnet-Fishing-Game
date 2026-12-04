import { describe, expect, it } from 'vitest';

import {
  CONTACT_FLOATS,
  FoliagePush,
  MAX_CONTACTS,
  createInteractor,
  nearestAnimals,
  releaseStep,
  trailSpacing,
  type Interactor,
} from './foliage-push.ts';

const FRAME = 1 / 60;

function walker(x: number, z: number, vx = 0, vz = 0, inPlants = true): Interactor {
  return {
    ...createInteractor(),
    id: 0,
    x,
    z,
    radius: 0.42,
    bottom: 0,
    top: 1.8,
    vx,
    vz,
    inPlants,
  };
}

/** The amplitudes of the contacts packed now. */
function amplitudes(push: FoliagePush): number[] {
  return Array.from(
    { length: push.count },
    (_, index) => push.shape[index * CONTACT_FLOATS + 3] ?? 0,
  );
}

describe('the spring of a released contact', () => {
  it('overshoots, wobbles, and settles in about a second', () => {
    const pair = [1, 0];
    let lowest = 1;
    let crossings = 0;
    let last = 1;
    for (let t = 0; t < 1.2; t += 1 / 240) {
      releaseStep(pair[0] ?? 0, pair[1] ?? 0, 1 / 240, pair);
      const value = pair[0] ?? 0;
      lowest = Math.min(lowest, value);
      if (Math.sign(value) !== Math.sign(last)) crossings += 1;
      last = value;
    }
    // It swings past rest (the wobble), more than once, and is nearly still after 1.2 s.
    expect(lowest).toBeLessThan(-0.2);
    expect(crossings).toBeGreaterThanOrEqual(2);
    expect(Math.abs(pair[0] ?? 1)).toBeLessThan(0.1);
  });
});

describe('the push of the plants', () => {
  it('follows an interactor with a live contact at full strength', () => {
    const push = new FoliagePush();
    const list = [walker(3, 4)];
    for (let frame = 0; frame < 60; frame += 1) push.update(FRAME, list, 1);
    expect(push.count).toBe(1);
    expect(push.shape[0]).toBeCloseTo(3);
    expect(push.shape[1]).toBeCloseTo(4);
    expect(push.shape[3]).toBeGreaterThan(0.95);
    // The circle around the contacts covers it and its margin.
    expect(push.reach[2]).toBeGreaterThan(0.42);
  });

  it('leaves a trail through plants that springs back once the walker has passed', () => {
    const push = new FoliagePush();
    const list = [walker(0, 0, 0, 3)];
    let z = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      z += 3 * FRAME;
      list[0] = walker(0, z, 0, 3);
      push.update(FRAME, list, 1);
    }
    // Several trail contacts behind the walker besides its live one.
    expect(push.count).toBeGreaterThan(2);
    // The walker stops; the trail behind it swings and dies out, the live contact stays.
    list[0] = walker(0, z, 0, 0);
    let negative = false;
    for (let frame = 0; frame < 120; frame += 1) {
      push.update(FRAME, list, 1);
      if (amplitudes(push).some((value) => value < -0.05)) negative = true;
    }
    expect(negative).toBe(true);
    // Only what still stands under the walker is left, held at full strength.
    expect(push.count).toBeLessThanOrEqual(2);
    for (const value of amplitudes(push)) expect(value).toBeGreaterThan(0.95);
    for (let index = 0; index < push.count; index += 1) {
      expect(Math.abs((push.shape[index * CONTACT_FLOATS + 1] ?? 0) - z)).toBeLessThan(0.42);
    }
  });

  it('leaves no trail outside plants', () => {
    const push = new FoliagePush();
    let z = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      z += 4 * FRAME;
      push.update(FRAME, [walker(0, z, 0, 4, false)], 1);
    }
    expect(push.count).toBe(1);
  });

  it('releases the contact of an interactor that goes away', () => {
    const push = new FoliagePush();
    for (let frame = 0; frame < 30; frame += 1) push.update(FRAME, [walker(0, 0)], 1);
    push.update(FRAME, [], 0);
    expect(push.count).toBe(1);
    for (let frame = 0; frame < 120; frame += 1) push.update(FRAME, [], 0);
    expect(push.count).toBe(0);
    expect(push.reach[2]).toBe(0);
  });

  it('never packs more contacts than the shader reads', () => {
    const push = new FoliagePush();
    const list: Interactor[] = [];
    let z = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      z += 12 * FRAME;
      list.length = 0;
      for (let index = 0; index < 3; index += 1) {
        list.push({ ...walker(index * 2, z, 0, 12), id: index + 1, radius: 1 });
      }
      push.update(FRAME, list, list.length);
      expect(push.count).toBeLessThanOrEqual(MAX_CONTACTS);
    }
    expect(push.count).toBeGreaterThan(3);
  });

  it('spaces a trail wider at speed', () => {
    expect(trailSpacing(0.42, 1.5)).toBeCloseTo(0.378);
    expect(trailSpacing(1, 15)).toBeCloseTo(1.8);
  });
});

describe('the animals that push plants', () => {
  it('are the nearest active ones within reach, nearest first', () => {
    const animals = [
      { active: true, x: 10, z: 0 },
      { active: false, x: 1, z: 0 },
      { active: true, x: 2, z: 0 },
      undefined,
      { active: true, x: 50, z: 0 },
      { active: true, x: 5, z: 0 },
    ];
    const out: number[] = [];
    const distances: number[] = [];
    const found = nearestAnimals(animals, 0, 0, 30, 2, out, distances);
    expect(found).toBe(2);
    expect(out.slice(0, found)).toEqual([2, 5]);
    expect(nearestAnimals(animals, 0, 0, 30, 5, out, distances)).toBe(3);
    expect(out.slice(0, 3)).toEqual([2, 5, 0]);
  });
});
