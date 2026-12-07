import { describe, expect, it } from 'vitest';

import {
  CastGround,
  HandPendulum,
  RopeChain,
  paidOutLength,
  type RopeGround,
} from './rope-chain.ts';
import { GRAVITY } from './throw-motion.ts';

const WATER = 0;
/** A bank 0.6 m over the water out to 2 m from the stance, then a bed 3 m down. */
const LAKE: RopeGround = {
  water: WATER,
  floorAt: (_x: number, z: number) => (z < 2 ? 0.6 : -3),
};

function pointAt(chain: RopeChain, index: number) {
  return {
    x: chain.points[index * 3] ?? 0,
    y: chain.points[index * 3 + 1] ?? 0,
    z: chain.points[index * 3 + 2] ?? 0,
  };
}

function run(chain: RopeChain, seconds: number, step: (t: number) => void): void {
  for (let t = 0; t < seconds; t += 1 / 60) step(t);
}

describe('the magnet hangs and swings from the fist', () => {
  it('hangs straight under a still hand at the rope length', () => {
    const pendulum = new HandPendulum();
    const hand = { x: 0, y: 1.2, z: 0 };
    pendulum.step(1 / 60, hand, 0.5);
    for (let frame = 0; frame < 120; frame += 1) pendulum.step(1 / 60, hand, 0.5);
    expect(pendulum.position.x).toBeCloseTo(0, 6);
    expect(pendulum.position.y).toBeCloseTo(0.7, 3);
  });

  it('swings at the period of a pendulum of its length and lags a moving hand', () => {
    const pendulum = new HandPendulum();
    const hand = { x: 0, y: 1, z: 0 };
    const length = 0.5;
    pendulum.reset({ x: 0, y: 1 - length * Math.cos(0.2), z: length * Math.sin(0.2) });
    let crossings = 0;
    let last = pendulum.position.z;
    let first = -1;
    let third = -1;
    for (let frame = 1; frame < 600; frame += 1) {
      pendulum.step(1 / 120, hand, length, 1);
      const z = pendulum.position.z;
      if (Math.sign(z) !== Math.sign(last) && last !== 0) {
        crossings += 1;
        if (crossings === 1) first = frame / 120;
        if (crossings === 3) third = frame / 120;
      }
      last = z;
    }
    const period = third - first;
    expect(period).toBeCloseTo(2 * Math.PI * Math.sqrt(length / GRAVITY), 1);

    // A hand moved quickly forward leaves the magnet behind it for a moment.
    const lag = new HandPendulum();
    const moving = { x: 0, y: 1, z: 0 };
    lag.step(1 / 60, moving, 0.5);
    for (let frame = 0; frame < 6; frame += 1) {
      moving.z += 0.06;
      lag.step(1 / 60, moving, 0.5);
    }
    expect(lag.position.z).toBeLessThan(moving.z - 0.05);
  });
});

describe('the rope follows the magnet and lies where it falls', () => {
  it('pulls straight when the rig shortens it below the distance of its ends', () => {
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 1.6, z: 0 };
    const magnet = { x: 0, y: -2.5, z: 9 };
    chain.reset(hand, { x: 0, y: 0, z: 5 });
    const chord = Math.hypot(9, 4.1);
    run(chain, 1.5, () => {
      chain.step(1 / 60, hand, magnet, chord * 0.99, LAKE);
    });
    for (let index = 1; index < chain.count - 1; index += 1) {
      const t = index / (chain.count - 1);
      const at = pointAt(chain, index);
      // The part under the water sags a little more (it is heavier than the water around it).
      expect(Math.abs(at.y - (1.6 + (-2.5 - 1.6) * t))).toBeLessThan(0.1);
      expect(Math.abs(at.z - 9 * t)).toBeLessThan(0.1);
    }
  });

  it('sinks a slack rope under the water and rests it on the bank, never under them', () => {
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 1.6, z: 0 };
    const magnet = { x: 0, y: -2.8, z: 9 };
    chain.reset(hand, magnet);
    run(chain, 4, () => {
      chain.step(1 / 60, hand, magnet, 13, LAKE);
    });
    let under = 0;
    for (let index = 1; index < chain.count - 1; index += 1) {
      const at = pointAt(chain, index);
      expect(at.y).toBeGreaterThanOrEqual(LAKE.floorAt(at.x, at.z) - 1e-4);
      if (at.z > 2.5) {
        // Out over the water it has gone under, never lying on or above the surface.
        expect(at.y).toBeLessThan(WATER);
        under += 1;
      }
    }
    expect(under).toBeGreaterThan(5);
    // The rope is never longer than what was paid out.
    expect(chain.measure()).toBeLessThan(13 * 1.03);
  });

  it('sags under gravity and drifts in the breeze while it pays out in the air', () => {
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 1.6, z: 0 };
    const magnet = { x: 0, y: 4, z: 0 };
    chain.reset(hand, hand);
    chain.windX = 0.5;
    run(chain, 0.8, (t) => {
      magnet.z = 8 * t;
      magnet.y = 1.6 + 6 * t - 0.5 * GRAVITY * t * t;
      const chord = Math.hypot(magnet.z, magnet.y - hand.y);
      chain.step(1 / 60, hand, magnet, chord * 1.05 + 0.25, LAKE);
    });
    const middle = pointAt(chain, 10);
    const straight = hand.y + (magnet.y - hand.y) * 0.5;
    expect(middle.y).toBeLessThan(straight);
    expect(middle.x).toBeGreaterThan(0);
  });

  it('stays finite through a long frame and a zero frame', () => {
    const chain = new RopeChain(8);
    const hand = { x: 0, y: 1, z: 0 };
    const magnet = { x: 0, y: 0, z: 30 };
    chain.reset(hand, hand);
    chain.step(5, hand, magnet, 40, LAKE);
    chain.step(0, hand, magnet, 40, LAKE);
    for (const value of chain.points) expect(Number.isFinite(value)).toBe(true);
  });
});

describe('the ground under a cast', () => {
  it('keeps the feet height under the angler and reads the samples beyond', () => {
    const ground = new CastGround(8);
    ground.begin(10, 20, 0, 2, 0.8, 0, 1, 0.7);
    for (let index = 0; index < 8; index += 1) ground.setSample(index, index < 2 ? 0.3 : -2);
    expect(ground.floorAt(10, 20.5)).toBe(0.8);
    expect(ground.floorAt(10, 21)).toBeCloseTo(0.3, 6);
    expect(ground.floorAt(10, 22.5)).toBeCloseTo(-2, 6);
    expect(ground.floorAt(10, 21.5)).toBeCloseTo((0.3 - 2) / 2, 6);
    // Beyond the last sample it keeps the last one.
    expect(ground.floorAt(10, 60)).toBeCloseTo(-2, 6);
    expect(ground.samplePoint(3, { x: 0, y: 0, z: 0 }).z).toBeCloseTo(23, 6);
  });
});

describe('the rope paid out in each stage', () => {
  it('runs out behind the flying magnet and never takes rope back in the air', () => {
    expect(paidOutLength('flight', 5, 0.5, 1 / 60)).toBeGreaterThan(5);
    expect(paidOutLength('flight', 2, 9, 1 / 60)).toBe(9);
  });

  it('lands with slack, tightens to just under the distance, and lies slack when given up', () => {
    const landed = paidOutLength('sink', 10, 10.5, 1 / 60);
    expect(landed).toBeGreaterThan(10.5);
    let length = landed;
    for (let frame = 0; frame < 120; frame += 1)
      length = paidOutLength('tighten', 10, length, 1 / 60);
    expect(length).toBeLessThan(10);
    expect(length).toBeGreaterThan(9.7);
    expect(paidOutLength('pull', 10, 12, 1 / 60)).toBeLessThan(12);
    let slack = 10;
    for (let frame = 0; frame < 120; frame += 1) slack = paidOutLength('giveUp', 10, slack, 1 / 60);
    expect(slack).toBeGreaterThan(10.5);
    expect(paidOutLength('rest', 0.4, 9, 1 / 60)).toBe(0.4);
  });
});

/** City River's quay: a deck 4.47 m up, its coping at 4.23 m, a wall at 1.05 m, a sloping bed. */
const QUAY_WATER = -0.5;
function quay(wallFootAtWater = false): CastGround {
  const ground = new CastGround(64);
  ground.begin(0, 0, 0, 1, 4.47, QUAY_WATER, 0.25);
  for (let index = 0; index < 64; index += 1) {
    const bed = Math.max(-3, -0.55 - (index - 5) * 0.04);
    // The shelf at the foot of the wall can read a little above the surface.
    const foot = wallFootAtWater && index >= 5 && index < 7 ? -0.43 : bed;
    ground.setSample(index, index < 3 ? 4.47 : index < 5 ? 4.23 : foot);
  }
  ground.findEdge();
  ground.setEdge(1.05, 4.23);
  return ground;
}

/** The deepest any segment of `chain` cuts into `ground`, meters. */
function deepestCut(chain: RopeChain, ground: CastGround): number {
  const p = chain.points;
  let worst = 0;
  for (let index = 0; index + 1 < chain.count; index += 1) {
    const a = index * 3;
    worst = Math.max(
      worst,
      ground.segmentLift(
        p[a] ?? 0,
        p[a + 1] ?? 0,
        p[a + 2] ?? 0,
        p[a + 3] ?? 0,
        p[a + 4] ?? 0,
        p[a + 5] ?? 0,
      ),
    );
  }
  return worst;
}

describe('the rope over a quay wall', () => {
  it('finds the wall where its foot reads at the water, and the floor on both sides of it', () => {
    for (const foot of [false, true]) {
      const ground = quay(foot);
      expect(ground.edgeAlong).toBeCloseTo(1.05, 6);
      expect(ground.edgeTop).toBeCloseTo(4.23, 6);
      expect(ground.floorAlong(0.5)).toBeCloseTo(4.47, 6);
      expect(ground.floorAlong(1.04)).toBeCloseTo(4.23, 6);
      expect(ground.floorAlong(1.06)).toBeLessThan(QUAY_WATER + 0.1);
    }
  });

  it('measures a taut line over the coping and a line let down the wall', () => {
    const ground = quay();
    const hand = { x: 0, y: 5.43, z: 0.24 };
    const magnet = { x: 0, y: -0.95, z: 4.7 };
    const chord = Math.hypot(magnet.z - hand.z, magnet.y - hand.y);
    const taut = ground.tautLength(hand, magnet);
    // Over the coping's corner: hand to corner, corner to magnet.
    const corner = Math.hypot(1.05 - 0.24, 4.23 - 5.43) + Math.hypot(4.7 - 1.05, -0.95 - 4.23);
    expect(taut).toBeCloseTo(Math.max(chord, corner), 3);
    const draped = ground.drapedLength(hand, magnet);
    expect(draped).toBeGreaterThan(taut + 1);
  });

  it('steps a point inside the wall out through its face, but lifts one just under the deck', () => {
    const ground = quay();
    const out = { x: 0, y: 0, z: 0 };
    expect(ground.wallOut(0, 2, 1.0, out)).toBe(true);
    expect(out.z).toBeCloseTo(0.06, 6);
    expect(ground.wallOut(0, 4.2, 0.5, out)).toBe(false);
    expect(ground.wallOut(0, 2, 1.2, out)).toBe(false);
  });

  it('lets the rope down over the edge and the wall into the water while the magnet sinks', () => {
    const ground = quay();
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 5.43, z: 0.24 };
    const magnet = { x: 0, y: 5, z: 0.6 };
    chain.reset(hand, magnet);
    let length = 0;
    const dt = 1 / 60;
    // The flight: out over the water and down into it.
    for (let t = 0; t < 1; t += dt) {
      magnet.z = 0.6 + 4.1 * t;
      magnet.y = Math.max(-0.95, 5 + 2 * t - 6.4 * t * t);
      length = paidOutLength('flight', ground.tautLength(hand, magnet), length, dt);
      chain.step(dt, hand, magnet, length, ground);
    }
    // The sink: down to the bed.
    for (let t = 0; t < 2.5; t += dt) {
      magnet.y = Math.max(-0.95, magnet.y - 1.5 * dt);
      const taut = ground.tautLength(hand, magnet);
      length = paidOutLength('sink', taut, length, dt, ground.drapedLength(hand, magnet));
      chain.step(dt, hand, magnet, length, ground);
      for (let index = 1; index < chain.count - 1; index += 1) {
        const at = pointAt(chain, index);
        expect(at.y).toBeGreaterThanOrEqual(ground.floorAlong(at.z) - 1e-3);
      }
      expect(deepestCut(chain, ground)).toBeLessThan(0.02);
    }
    // From the coping the rope hangs down in a sag to where it enters the water (never a rod
    // across the air above that line), and under the water it lies toward the magnet.
    let entry = -1;
    for (let index = 1; index < chain.count; index += 1) {
      if (pointAt(chain, index).y < QUAY_WATER) {
        entry = index;
        break;
      }
    }
    expect(entry).toBeGreaterThan(0);
    const wet = pointAt(chain, entry);
    let sag = 0;
    for (let index = 1; index < entry; index += 1) {
      const at = pointAt(chain, index);
      if (at.z <= ground.edgeAlong) continue;
      const t = (at.z - ground.edgeAlong) / Math.max(1e-6, wet.z - ground.edgeAlong);
      const line = ground.edgeTop + (wet.y - ground.edgeTop) * Math.min(1, Math.max(0, t));
      expect(at.y).toBeLessThan(line + 0.05);
      sag = Math.max(sag, line - at.y);
    }
    expect(sag).toBeGreaterThan(0.15);
    for (let index = entry; index < chain.count; index += 1) {
      expect(pointAt(chain, index).y).toBeLessThan(QUAY_WATER + 0.05);
    }
    expect(chain.measure()).toBeGreaterThan(ground.tautLength(hand, magnet) + 0.5);
  });

  it('takes the line in over the coping as the angler pulls, shorter with each pull', () => {
    const ground = quay();
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 5.43, z: 0.24 };
    const magnet = { x: 0, y: -0.95, z: 4.7 };
    chain.reset(hand, magnet);
    let length = ground.drapedLength(hand, magnet) * 1.05;
    const dt = 1 / 60;
    for (let t = 0; t < 0.8; t += dt) {
      length = paidOutLength('tighten', ground.tautLength(hand, magnet), length, dt);
      chain.step(dt, hand, magnet, length, ground);
    }
    const tightened = length;
    let last = length;
    for (let t = 0; t < 1.5; t += dt) {
      magnet.z = 4.7 - 0.6 * t;
      length = paidOutLength('pull', ground.tautLength(hand, magnet), length, dt);
      expect(length).toBeLessThanOrEqual(last + 1e-9);
      last = length;
      chain.step(dt, hand, magnet, length, ground);
      expect(deepestCut(chain, ground)).toBeLessThan(0.02);
    }
    expect(length).toBeLessThan(tightened - 0.4);
    // Taut: the rope runs about the length of the way over the coping.
    expect(chain.measure()).toBeLessThan(ground.tautLength(hand, magnet) * 1.03);
  });
});
