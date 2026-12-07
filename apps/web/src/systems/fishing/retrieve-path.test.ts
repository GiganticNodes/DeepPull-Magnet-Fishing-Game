import { describe, expect, it } from 'vitest';

import { APPROACH_OUT, RetrievePath, WALL_CLEAR } from './retrieve-path.ts';
import { CastGround } from './rope-chain.ts';

const WATER = -0.5;
const EYE = 0.05;

/** City River's quay: a deck 4.47 m up, its coping at 4.23 m, a wall at 1.05 m, a sloping bed. */
function quay(): CastGround {
  const ground = new CastGround(64);
  ground.begin(0, 0, 0, 1, 4.47, WATER, 0.25);
  for (let index = 0; index < 64; index += 1) {
    ground.setSample(index, index < 3 ? 4.47 : index < 5 ? 4.23 : -0.55 - (index - 5) * 0.05);
  }
  ground.findEdge();
  ground.setEdge(1.05, 4.23);
  return ground;
}

/** A natural bank sloping into the water from the angler's feet. */
function bank(): CastGround {
  const ground = new CastGround(64);
  ground.begin(0, 0, 0, 1, -0.26, WATER, 0.25);
  for (let index = 0; index < 64; index += 1) ground.setSample(index, -0.26 - index * 0.06);
  ground.findEdge();
  return ground;
}

describe('the way the magnet comes in', () => {
  it('comes under the water to the quay, up through the surface at the wall, and up the wall', () => {
    const ground = quay();
    const path = new RetrievePath();
    const scratch = { x: 0, y: 0, z: 0 };
    path.plan({ x: 0, y: -1.1, z: 5 }, ground, EYE, scratch);
    const out = { x: 0, y: 0, z: 0 };
    const surfaced = path.surfaceShare();
    expect(surfaced).toBeGreaterThan(0.1);
    expect(surfaced).toBeLessThan(0.6);
    // Under the water up to where it breaks the surface, and right off the wall when it does.
    for (let share = 0; share < surfaced - 0.01; share += 0.02) {
      expect(path.at(out, share).y).toBeLessThan(WATER);
    }
    path.at(out, surfaced);
    expect(out.z).toBeGreaterThan(ground.edgeAlong);
    expect(out.z).toBeLessThan(ground.edgeAlong + APPROACH_OUT);
    // Up the wall, never into it, and over the coping at the end.
    for (let share = surfaced; share <= 1; share += 0.02) {
      path.at(out, share);
      if (out.y < ground.edgeTop)
        expect(out.z).toBeGreaterThanOrEqual(ground.edgeAlong + WALL_CLEAR * 0.75);
    }
    path.end(out);
    expect(out.y).toBeGreaterThan(ground.edgeTop);
    expect(out.z).toBeLessThan(ground.edgeAlong);
  });

  it('drags the magnet up a low bank out of the water', () => {
    const ground = bank();
    const path = new RetrievePath();
    const out = { x: 0, y: 0, z: 0 };
    path.plan({ x: 0, y: -1.2, z: 6 }, ground, EYE, { x: 0, y: 0, z: 0 });
    path.end(out);
    expect(out.z).toBeLessThan(ground.edgeAlong);
    expect(out.y).toBeGreaterThan(WATER);
    // Resting on the bank by its body, not floating over it.
    expect(out.y).toBeGreaterThanOrEqual(ground.floorAlong(out.z) + EYE - 1e-6);
    expect(out.y).toBeLessThan(ground.feetHeight + EYE + 0.05);
    // Every step of the way rises or stays: it never dips once it heads in.
    let last = Number.NEGATIVE_INFINITY;
    for (let share = 0; share <= 1; share += 0.05) {
      const y = path.at(out, share).y;
      expect(y).toBeGreaterThanOrEqual(last - 1e-6);
      last = y;
    }
  });

  it('rises straight up where the line meets no bank', () => {
    const ground = new CastGround(8);
    ground.begin(0, 0, 0, 1, 0, WATER, 1);
    for (let index = 0; index < 8; index += 1) ground.setSample(index, 0.3);
    ground.findEdge();
    const path = new RetrievePath();
    const out = { x: 0, y: 0, z: 0 };
    path.plan({ x: 0, y: -1, z: 4 }, ground, EYE, { x: 0, y: 0, z: 0 });
    path.end(out);
    expect(out.z).toBeCloseTo(4, 6);
    expect(out.y).toBeGreaterThan(WATER);
  });
});
