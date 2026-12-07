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
      expect(Math.abs(at.y - (1.6 + (-2.5 - 1.6) * t))).toBeLessThan(0.08);
      expect(Math.abs(at.z - 9 * t)).toBeLessThan(0.08);
    }
  });

  it('lets a slack rope float on the water and rest on the bank, never under them', () => {
    const chain = new RopeChain(20);
    const hand = { x: 0, y: 1.6, z: 0 };
    const magnet = { x: 0, y: -0.2, z: 9 };
    chain.reset(hand, magnet);
    run(chain, 3, () => {
      chain.step(1 / 60, hand, magnet, 13, LAKE);
    });
    let onWater = 0;
    for (let index = 1; index < chain.count - 1; index += 1) {
      const at = pointAt(chain, index);
      expect(at.y).toBeGreaterThanOrEqual(LAKE.floorAt(at.x, at.z) - 1e-4);
      if (at.z > 2.5 && at.z < 8) {
        // Floating: at the surface, not sunk to the bed.
        expect(Math.abs(at.y - WATER)).toBeLessThan(0.1);
        onWater += 1;
      }
    }
    expect(onWater).toBeGreaterThan(5);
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
