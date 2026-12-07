import { describe, expect, it } from 'vitest';

import type { RigStage } from './rig-stage.ts';
import { RopeChain, type RopeGround } from './rope-chain.ts';
import {
  ELBOW_FLEX_MAX,
  ELBOW_FLEX_MIN,
  HOLD_IN_SECONDS,
  HOLD_OUT_SECONDS,
  HOLD_POLE,
  HOLD_REACH,
  LEAN_BACK,
  LEAN_ROCK,
  LIFT_AT_SECONDS,
  LEAN_OUT_SECONDS,
  WRIST_MAX,
  coilAtFeet,
  elbowFlexion,
  elbowToward,
  handsPull,
  holdWeight,
  holdWrist,
  leanBack,
  solveArm,
  tailLength,
  wristExcess,
} from './rope-hold.ts';

const UPPER = 0.28;
const LOWER = 0.26;
const SHOULDER = { x: -0.18, y: 1.4, z: 0 };

describe('the right arm holds the rope while the magnet flies and sinks', () => {
  it('comes in after the release, holds through the sink, and is gone once the line tightens', () => {
    expect(holdWeight('throw', 0.3)).toBe(0);
    expect(holdWeight('flight', 0)).toBe(0);
    expect(holdWeight('flight', HOLD_IN_SECONDS / 2)).toBeCloseTo(0.5, 6);
    expect(holdWeight('flight', HOLD_IN_SECONDS)).toBe(1);
    expect(holdWeight('sink', 5)).toBe(1);
    expect(holdWeight('tighten', 0)).toBe(1);
    expect(holdWeight('tighten', HOLD_OUT_SECONDS)).toBe(0);
    for (const stage of ['pull', 'surface', 'show', 'stuck', 'giveUp', 'rest'] as const) {
      expect(holdWeight(stage, 1)).toBe(0);
    }
    // Never a jump: the weight changes a little from one frame to the next.
    let last = holdWeight('flight', 0);
    for (let t = 1 / 60; t < HOLD_IN_SECONDS + 0.1; t += 1 / 60) {
      const now = holdWeight('flight', t);
      expect(Math.abs(now - last)).toBeLessThan(0.08);
      last = now;
    }
  });

  it('holds the fist low in front of the right hip, swaying a little with the breath', () => {
    const still = holdWrist({ x: 0, y: 0, z: 0 }, 1.3, true);
    expect(still.x).toBeLessThan(0);
    expect(still.y).toBeLessThan(-0.4);
    expect(still.z).toBeGreaterThan(0.3);
    const moving = holdWrist({ x: 0, y: 0, z: 0 }, 0.8, false);
    expect(Math.hypot(moving.x - still.x, moving.y - still.y)).toBeLessThan(0.02);
  });

  it('solves the arm within the elbow limits, bent toward the pole, for any target', () => {
    const elbow = { x: 0, y: 0, z: 0 };
    const wrist = { x: 0, y: 0, z: 0 };
    const targets = [
      { x: -0.3, y: 1.0, z: 0.3 },
      // Out of reach: the solve stops short and the elbow stays soft.
      { x: -0.2, y: 0.2, z: 1.5 },
      // Too near: the fold stops at its tightest bend.
      { x: -0.18, y: 1.38, z: 0.02 },
      { x: -0.6, y: 1.1, z: -0.1 },
    ];
    for (const target of targets) {
      solveArm(elbow, wrist, SHOULDER, target, HOLD_POLE, UPPER, LOWER);
      const flex = elbowFlexion(SHOULDER, elbow, wrist);
      expect(flex).toBeGreaterThanOrEqual(ELBOW_FLEX_MIN - 1e-6);
      expect(flex).toBeLessThanOrEqual(ELBOW_FLEX_MAX + 1e-6);
      expect(elbowToward(SHOULDER, elbow, wrist, HOLD_POLE)).toBeGreaterThan(0);
      expect(
        Math.hypot(elbow.x - SHOULDER.x, elbow.y - SHOULDER.y, elbow.z - SHOULDER.z),
      ).toBeCloseTo(UPPER, 6);
      expect(Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y, wrist.z - elbow.z)).toBeCloseTo(
        LOWER,
        6,
      );
      expect(
        Math.hypot(wrist.x - SHOULDER.x, wrist.y - SHOULDER.y, wrist.z - SHOULDER.z),
      ).toBeLessThanOrEqual((UPPER + LOWER) * HOLD_REACH + 1e-6);
    }
  });

  it('never writes NaN for an arm without length or a target on the shoulder', () => {
    const elbow = { x: 0, y: 0, z: 0 };
    const wrist = { x: 0, y: 0, z: 0 };
    solveArm(elbow, wrist, SHOULDER, SHOULDER, HOLD_POLE, 0, 0);
    solveArm(elbow, wrist, SHOULDER, SHOULDER, HOLD_POLE, UPPER, LOWER);
    for (const value of [elbow.x, elbow.y, elbow.z, wrist.x, wrist.y, wrist.z]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    solveArm(elbow, wrist, SHOULDER, SHOULDER, { x: 0, y: -1, z: 0 }, UPPER, LOWER);
    expect(elbowFlexion(SHOULDER, elbow, wrist)).toBeLessThanOrEqual(ELBOW_FLEX_MAX + 1e-6);
  });

  it('measures how far a hand bends past the wrist limit', () => {
    const fore = { x: 0, y: 0, z: 1 };
    expect(wristExcess(fore, { x: 0, y: 0, z: 1 })).toBe(0);
    const seventy = (70 * Math.PI) / 180;
    expect(wristExcess(fore, { x: 0, y: -Math.sin(seventy), z: Math.cos(seventy) })).toBeCloseTo(
      seventy - WRIST_MAX,
      6,
    );
  });
});

describe('the angler leans back while he pulls hand over hand', () => {
  it('leans in as the line tightens, rocks with each pull, and straightens for the lift', () => {
    expect(leanBack('sink', 1)).toBe(0);
    expect(leanBack('tighten', 0)).toBe(0);
    expect(leanBack('pull', 1, true)).toBeCloseTo(LEAN_BACK, 6);
    let low = Number.POSITIVE_INFINITY;
    let high = 0;
    for (let t = 0; t < 1; t += 1 / 60) {
      const lean = leanBack('pull', t);
      low = Math.min(low, lean);
      high = Math.max(high, lean);
    }
    expect(low).toBeGreaterThan(0);
    expect(high - low).toBeGreaterThan(LEAN_BACK * LEAN_ROCK);
    expect(leanBack('surface', LIFT_AT_SECONDS + LEAN_OUT_SECONDS, true)).toBe(0);
    expect(leanBack('show', 0.5)).toBe(0);
  });
});

describe('the hold and the lean never jump from one stage to the next', () => {
  const FRAME = 1 / 60;

  /** The lean on every frame of stages run one after another, on one clock. */
  function leanThrough(stages: readonly (readonly [RigStage | 'rest', number])[]): number {
    let clock = 0;
    let last: number | undefined;
    let worst = 0;
    for (const [stage, length] of stages) {
      for (let t = 0; t < length; t += FRAME) {
        const left = stage === 'slack' ? length - t : Number.POSITIVE_INFINITY;
        const lean = leanBack(stage, t, false, clock, left);
        if (last !== undefined) worst = Math.max(worst, Math.abs(lean - last));
        last = lean;
        clock += FRAME;
      }
    }
    return worst;
  }

  it('carries the lean through every way a pull can end', () => {
    // The rock alone moves the lean by at most this much in a frame.
    const rockStep = LEAN_BACK * LEAN_ROCK * ((2 * Math.PI) / 0.5) * FRAME * 1.6;
    const ways: (readonly (readonly [RigStage | 'rest', number])[])[] = [
      [
        ['sink', 1.4],
        ['tighten', 0.9],
        ['pull', 1.73],
        ['surface', 2.6],
        ['show', 2.6],
        ['rest', 1],
      ],
      [
        ['sink', 1.4],
        ['tighten', 0.9],
        ['pull', 2.11],
        ['stuck', 3],
        ['giveUp', 2],
        ['rest', 1],
      ],
      [
        ['sink', 1.4],
        ['tighten', 0.9],
        ['pull', 1.87],
        ['blast', 1],
        ['show', 2.6],
        ['rest', 1],
      ],
      [
        ['sink', 1.9],
        ['slack', 2.2],
        ['rest', 1],
      ],
    ];
    for (const way of ways) expect(leanThrough(way)).toBeLessThan(rockStep);
  });

  it('lets the hold go when a failed cast brings the empty line in', () => {
    expect(holdWeight('slack', 0)).toBe(1);
    expect(holdWeight('slack', HOLD_OUT_SECONDS)).toBe(0);
    let last = holdWeight('sink', 1);
    for (let t = 0; t < HOLD_OUT_SECONDS + 0.1; t += FRAME) {
      const now = holdWeight('slack', t);
      expect(Math.abs(now - last)).toBeLessThan(0.08);
      last = now;
    }
  });
});

describe('the tail of the rope', () => {
  it('is pulled hand over hand until the lift, and lies coiled at the feet until the angler rests', () => {
    expect(handsPull('pull', 1)).toBe(true);
    expect(handsPull('surface', LIFT_AT_SECONDS - 0.01)).toBe(true);
    expect(handsPull('surface', LIFT_AT_SECONDS)).toBe(false);
    expect(handsPull('show', 0.5)).toBe(false);
    for (const stage of [
      'tighten',
      'pull',
      'surface',
      'show',
      'stuck',
      'giveUp',
      'blast',
    ] as const) {
      expect(coilAtFeet(stage)).toBe(true);
    }
    for (const stage of ['rest', 'ready', 'throw', 'flight', 'sink'] as const) {
      expect(coilAtFeet(stage)).toBe(false);
      expect(coilAtFeet(stage, true)).toBe(false);
    }
    // A find held up from the fist: the left hand takes the coil back as the result shows. Up to
    // the show, and for a result that disappoints, the coil stays at the feet.
    expect(coilAtFeet('show', true)).toBe(false);
    expect(coilAtFeet('show', false)).toBe(true);
    expect(coilAtFeet('surface', true)).toBe(true);
    expect(tailLength(0.6, 0)).toBeGreaterThan(0.6 + 0.3);
    expect(tailLength(1.8, 1)).toBeGreaterThan(1.8 + 0.4);
    expect(Number.isFinite(tailLength(Number.NaN, Number.NaN))).toBe(true);
  });

  it('never stretches straight while the coil goes back to the hand under a find held up', () => {
    // The show of a catch: the fist holds the magnet up in front of the chest (the last frame of
    // `fish_lift`) while the tail's far end rises from the coil at the feet to the left hand at the
    // hip over `ROUTE_SECONDS` (0.3 s, `FishingRig.tsx`), as the rig mixes it. Frames as slow as a
    // loaded machine's.
    const floor: RopeGround = { water: Number.NEGATIVE_INFINITY, floorAt: () => 0 };
    const route = 0.3;
    const feet = { x: 0.2, y: 0.01, z: 0.3 };
    const hip = { x: 0.24, y: 0.92, z: 0.02 };
    const fist = { x: -0.22, y: 1.12, z: 0.32 };
    const from = { ...feet };
    for (const frame of [1 / 60, 1 / 10]) {
      const tail = new RopeChain(8);
      tail.reset(feet, fist);
      for (let t = 0; t < 3; t += frame) {
        const grounded = 1 - Math.min(1, t / route);
        from.x = hip.x + (feet.x - hip.x) * grounded;
        from.y = hip.y + (feet.y - hip.y) * grounded;
        from.z = hip.z + (feet.z - hip.z) * grounded;
        const span = Math.hypot(fist.x - from.x, fist.y - from.y, fist.z - from.z);
        tail.step(frame, from, fist, tailLength(span, grounded), floor);
        if (t < route + 0.3) continue;
        // Between the hands the rope hangs in a loop well below the line from hand to hand.
        const dx = (fist.x - from.x) / span;
        const dy = (fist.y - from.y) / span;
        const dz = (fist.z - from.z) / span;
        let bow = 0;
        for (let index = 1; index < tail.count - 1; index += 1) {
          const x = (tail.points[index * 3] ?? 0) - from.x;
          const y = (tail.points[index * 3 + 1] ?? 0) - from.y;
          const z = (tail.points[index * 3 + 2] ?? 0) - from.z;
          const along = x * dx + y * dy + z * dz;
          bow = Math.max(bow, Math.hypot(x - dx * along, y - dy * along, z - dz * along));
        }
        expect(bow).toBeGreaterThan(0.1);
      }
    }
  });
});
