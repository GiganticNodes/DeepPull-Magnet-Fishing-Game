import { GraphNode, Quat, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { DEG_TO_RAD } from '../../engine/math/scalar.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { WALK_SPEED } from '../../entities/player/on-foot.ts';
import {
  BANK_SPRING,
  LEAN_SPINE_BONE,
  MAX_BACK_PITCH_DEGREES,
  MAX_FORWARD_PITCH_DEGREES,
  PITCH_SPRING,
  RUN_MAX_BANK_DEGREES,
  RunLean,
  WALK_MAX_BANK_DEGREES,
  applyRunLean,
  bankTarget,
  pitchTarget,
  poseRunLean,
  stepSpring,
  type Spring,
} from './run-lean.ts';

const FRAME = 1 / 60;

/** Runs the lean for `seconds` at a steady speed and turn rate, from `heading`. */
function hold(
  lean: RunLean,
  speed: number,
  turnRate: number,
  seconds: number,
  heading = 0,
): number {
  let h = heading;
  for (let t = 0; t < seconds; t += FRAME) {
    h += turnRate * FRAME;
    lean.update(speed, h, FRAME, true);
  }
  return h;
}

describe('bankTarget', () => {
  it('leans into the turn: to his left turning left, to his right turning right', () => {
    expect(bankTarget(RUN_SPEED, 2)).toBeGreaterThan(0);
    expect(bankTarget(RUN_SPEED, -2)).toBeLessThan(0);
    expect(bankTarget(RUN_SPEED, -2)).toBeCloseTo(-bankTarget(RUN_SPEED, 2), 10);
  });

  it('is upright going straight or standing', () => {
    expect(bankTarget(RUN_SPEED, 0)).toBe(0);
    expect(bankTarget(0, 5)).toBe(0);
    expect(bankTarget(Number.NaN, 5)).toBe(0);
  });

  it('grows with speed and turn rate, and is capped lower at a walk than at the run', () => {
    expect(bankTarget(RUN_SPEED, 1)).toBeGreaterThan(bankTarget(RUN_SPEED, 0.5));
    expect(bankTarget(RUN_SPEED, 9)).toBeCloseTo(RUN_MAX_BANK_DEGREES * DEG_TO_RAD, 10);
    expect(bankTarget(WALK_SPEED, 9)).toBeCloseTo(WALK_MAX_BANK_DEGREES * DEG_TO_RAD, 10);
  });
});

describe('pitchTarget', () => {
  it('tips forward speeding up and back slowing down, within its caps', () => {
    expect(pitchTarget(2)).toBeGreaterThan(0);
    expect(pitchTarget(-2)).toBeLessThan(0);
    expect(pitchTarget(100)).toBeCloseTo(MAX_FORWARD_PITCH_DEGREES * DEG_TO_RAD, 10);
    expect(pitchTarget(-100)).toBeCloseTo(-MAX_BACK_PITCH_DEGREES * DEG_TO_RAD, 10);
    expect(pitchTarget(0)).toBe(0);
    expect(pitchTarget(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('stepSpring', () => {
  it('reaches its target and stays stable on long frames', () => {
    const spring: Spring = { value: 0, velocity: 0 };
    stepSpring(spring, 1, PITCH_SPRING.stiffness, PITCH_SPRING.damping, 2);
    expect(spring.value).toBeCloseTo(1, 3);
    stepSpring(spring, 0, BANK_SPRING.stiffness, BANK_SPRING.damping, 1);
    expect(Math.abs(spring.value)).toBeLessThan(0.05);
  });

  it('the pitch settles past its target once (a stop rocks back and settles)', () => {
    const spring: Spring = { value: 0, velocity: 0 };
    let peak = 0;
    for (let t = 0; t < 1.5; t += FRAME) {
      stepSpring(spring, 1, PITCH_SPRING.stiffness, PITCH_SPRING.damping, FRAME);
      peak = Math.max(peak, spring.value);
    }
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThan(1.2);
    expect(spring.value).toBeCloseTo(1, 2);
  });

  it('the bank never overshoots more than a hair (no wobble in a turn)', () => {
    const spring: Spring = { value: 0, velocity: 0 };
    let peak = 0;
    for (let t = 0; t < 2; t += FRAME) {
      stepSpring(spring, 1, BANK_SPRING.stiffness, BANK_SPRING.damping, FRAME);
      peak = Math.max(peak, spring.value);
    }
    expect(peak).toBeLessThan(1.01);
  });
});

describe('RunLean', () => {
  it('banks into a steady run turn and comes back upright going straight', () => {
    const lean = new RunLean();
    hold(lean, RUN_SPEED, 0, 0.5);
    const heading = hold(lean, RUN_SPEED, 2, 1);
    expect(lean.bank.value).toBeCloseTo(bankTarget(RUN_SPEED, 2), 2);
    hold(lean, RUN_SPEED, 0, 1.5, heading);
    expect(Math.abs(lean.bank.value)).toBeLessThan(0.002);
  });

  it('turns across the heading seam without a jump', () => {
    const lean = new RunLean();
    hold(lean, RUN_SPEED, 2, 1, Math.PI - 0.5);
    expect(lean.bank.value).toBeGreaterThan(0);
    expect(lean.bank.value).toBeLessThan(RUN_MAX_BANK_DEGREES * DEG_TO_RAD + 1e-6);
  });

  it('tips forward while the run builds up and back while it stops', () => {
    const lean = new RunLean();
    let speed = 0;
    let most = 0;
    for (let t = 0; t < 0.6; t += FRAME) {
      speed = Math.min(RUN_SPEED, speed + 4.5 * FRAME);
      lean.update(speed, 0, FRAME, true);
      most = Math.max(most, lean.pitch.value);
    }
    expect(most).toBeGreaterThan(3 * DEG_TO_RAD);
    let least = 0;
    for (let t = 0; t < 0.8; t += FRAME) {
      speed = Math.max(0, speed - 6 * FRAME);
      lean.update(speed, 0, FRAME, true);
      least = Math.min(least, lean.pitch.value);
    }
    expect(least).toBeLessThan(-2 * DEG_TO_RAD);
    expect(least).toBeGreaterThan(-(MAX_BACK_PITCH_DEGREES + 1.5) * DEG_TO_RAD);
    hold(lean, 0, 0, 1.5);
    expect(Math.abs(lean.pitch.value)).toBeLessThan(0.2 * DEG_TO_RAD);
  });

  it('eases upright while inactive, and reset stands it upright at once', () => {
    const lean = new RunLean();
    hold(lean, RUN_SPEED, 3, 1);
    expect(lean.bank.value).toBeGreaterThan(0);
    for (let t = 0; t < 1.5; t += FRAME) lean.update(RUN_SPEED, 0, FRAME, false);
    expect(Math.abs(lean.bank.value)).toBeLessThan(0.002);
    hold(lean, RUN_SPEED, 3, 1);
    lean.reset();
    expect(lean.bank.value).toBe(0);
    expect(lean.pitch.value).toBe(0);
  });

  it('ignores frames without time', () => {
    const lean = new RunLean();
    lean.update(RUN_SPEED, 0, 0, true);
    lean.update(RUN_SPEED, 1, 0, true);
    expect(lean.bank.value).toBe(0);
  });
});

describe('applyRunLean', () => {
  /** A model root facing +Z (his left on +X) with a spine joint above it. */
  function model(): { root: GraphNode; spine: GraphNode; head: GraphNode } {
    const root = new GraphNode('root');
    const spine = new GraphNode('spine');
    spine.setLocalPosition(0, 1, 0);
    // A Mixamo-like bone with a turn of its own: the lean must not depend on it.
    spine.setLocalEulerAngles(0, 90, 0);
    const head = new GraphNode('head');
    head.setPosition(0, 1.6, 0);
    root.addChild(spine);
    spine.addChild(head);
    head.setPosition(0, 1.6, 0);
    return { root, spine, head };
  }

  it('banks the root about its forward axis toward his left for a positive bank', () => {
    const { root, spine, head } = model();
    applyRunLean(root, new Quat(), spine, 10 * DEG_TO_RAD, 0);
    const top = head.getPosition();
    expect(top.x).toBeGreaterThan(0.2);
    expect(Math.abs(top.z)).toBeLessThan(1e-6);
  });

  it('tips the trunk forward (+Z) above the spine joint, the root unturned', () => {
    const { root, spine, head } = model();
    applyRunLean(root, new Quat(), spine, 0, 8 * DEG_TO_RAD);
    const top = head.getPosition();
    expect(top.z).toBeGreaterThan(0.05);
    expect(Math.abs(top.x)).toBeLessThan(1e-6);
    expect(spine.getPosition().distance(new Vec3(0, 1, 0))).toBeLessThan(1e-6);
  });

  it('keeps the rest rotation of the root and sets it absolutely every frame', () => {
    const { root, spine } = model();
    const rest = new Quat().setFromEulerAngles(0, 30, 0);
    applyRunLean(root, rest, spine, 0.1, 0);
    applyRunLean(root, rest, spine, 0, 0);
    const now = root.getLocalRotation();
    expect(
      Math.abs(now.x - rest.x) + Math.abs(now.y - rest.y) + Math.abs(now.z - rest.z),
    ).toBeLessThan(1e-6);
  });
});

describe('poseRunLean', () => {
  /** A model root facing +Z with the lower spine bone of the player model. */
  function player(): { root: GraphNode; head: GraphNode } {
    const root = new GraphNode('player');
    const spine = new GraphNode(LEAN_SPINE_BONE);
    spine.setLocalPosition(0, 1, 0);
    const head = new GraphNode('head');
    head.setLocalPosition(0, 0.6, 0);
    root.addChild(spine);
    spine.addChild(head);
    return { root, head };
  }

  it('banks the model into a run turn on the frames it is posed', () => {
    const { root, head } = player();
    let heading = 0;
    let now = 0;
    for (let t = 0; t < 1; t += FRAME) {
      heading += 2 * FRAME;
      now += FRAME * 1000;
      poseRunLean(root, RUN_SPEED, heading, FRAME, true, now);
    }
    expect(head.getPosition().x).toBeGreaterThan(0.1);
  });

  it('reads a jump in heading after a pause as a fresh start, not a turn', () => {
    const { root, head } = player();
    poseRunLean(root, RUN_SPEED, 0, FRAME, true, 0);
    // Back on foot two seconds later, facing the other way.
    poseRunLean(root, RUN_SPEED, 3, FRAME, true, 2000);
    poseRunLean(root, RUN_SPEED, 3, FRAME, true, 2000 + FRAME * 1000);
    expect(Math.abs(head.getPosition().x)).toBeLessThan(1e-6);
  });
});
