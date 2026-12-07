import { describe, expect, it } from 'vitest';

import { JUMP_SPEED } from './jump.ts';
import {
  FALL_POSE_SPEED,
  JumpMotion,
  MAX_LAND_CROUCH,
  landCrouch,
  landCurve,
  landLength,
  landTiming,
  type JumpFacts,
  type JumpPose,
  type JumpState,
} from './jump-motion.ts';

const G = 9.81;
const FRAME = 1 / 120;
const STEP = 1 / 60;

type Writable<T> = { -readonly [K in keyof T]: T[K] };

const CHANNELS = [
  'crouch',
  'tilt',
  'lean',
  'lift',
  'pin',
  'toe',
  'pivot',
  'swing',
  'spread',
  'elbow',
] as const;

interface Sample {
  readonly time: number;
  readonly state: JumpState;
  readonly pose: Readonly<JumpPose>;
  /** Height of the body's feet over the ground it left. */
  readonly height: number;
  readonly phase: JumpFacts['phase'];
}

/**
 * A stand-in for the physics of `jump.ts` and the on foot rig: a press, the wind-up, a ballistic
 * flight from `launchSpeed` (or a fall from `dropHeight` with no jump), and the touchdown on
 * ground `groundAt` meters under the start. The physics steps at 60 Hz, the figure is drawn at
 * 120 Hz, as in the game.
 */
function simulate(options: {
  readonly windup?: number;
  readonly groundSpeed?: number;
  readonly jump?: boolean;
  readonly dropHeight?: number;
  readonly seconds?: number;
  readonly enabledUntil?: number;
}): Sample[] {
  const windup = options.windup ?? 0.12;
  const jump = options.jump ?? true;
  const motion = new JumpMotion();
  const facts: Writable<JumpFacts> = {
    enabled: true,
    phase: 'ground',
    jumped: false,
    fallSpeed: 0,
    grounded: true,
    landSpeed: 0,
    landings: 3,
    windup,
    groundSpeed: options.groundSpeed ?? 0,
  };
  let y = options.dropHeight ?? 0;
  let v = 0; // up
  let phaseSeconds = 0;
  let stepClock = 0;
  const samples: Sample[] = [];
  // Standing still a moment first.
  for (let time = 0; time < 0.2; time += FRAME) motion.update(facts, FRAME);
  if (!jump) {
    facts.grounded = false;
    facts.phase = 'ground';
  } else {
    facts.phase = 'windup';
  }
  for (let time = 0; time < (options.seconds ?? 1.6); time += FRAME) {
    stepClock += FRAME;
    while (stepClock >= STEP - 1e-9) {
      stepClock -= STEP;
      phaseSeconds += STEP;
      if (facts.phase === 'windup' && phaseSeconds >= windup - 1e-9) {
        facts.phase = 'air';
        facts.jumped = true;
        facts.grounded = false;
        v = JUMP_SPEED;
        phaseSeconds = 0;
      }
      const airborne = facts.phase === 'air' || !facts.grounded;
      if (airborne) {
        v -= G * STEP;
        y += v * STEP;
        facts.fallSpeed = -v;
        if (!jump && facts.phase === 'ground' && phaseSeconds >= 0.25) {
          facts.phase = 'air';
          phaseSeconds = 0;
        }
        if (y <= 0) {
          y = 0;
          facts.landSpeed = -v;
          facts.landings += 1;
          facts.grounded = true;
          facts.phase = facts.phase === 'air' ? 'land' : 'ground';
          phaseSeconds = 0;
          v = 0;
        }
      } else {
        facts.fallSpeed = 0;
        if (facts.phase === 'land' && phaseSeconds >= 0.4) facts.phase = 'ground';
      }
    }
    facts.enabled = options.enabledUntil === undefined || time < options.enabledUntil;
    const pose = motion.update(facts, FRAME);
    samples.push({ time, state: motion.state, pose: { ...pose }, height: y, phase: facts.phase });
  }
  return samples;
}

function peak(samples: readonly Sample[], key: (typeof CHANNELS)[number], state?: JumpState) {
  let best = 0;
  for (const sample of samples) {
    if (state !== undefined && sample.state !== state) continue;
    best = Math.max(best, sample.pose[key]);
  }
  return best;
}

describe('the jump motion', () => {
  it('crouches with the arms back in the wind-up, then pushes and swings them up', () => {
    const samples = simulate({});
    const windup = samples.filter((sample) => sample.state === 'windup');
    expect(windup.length).toBeGreaterThan(5);
    // The knees bend 7 cm or more before the takeoff, and the arms go back.
    expect(peak(samples, 'crouch', 'windup')).toBeGreaterThan(0.07);
    expect(Math.min(...windup.map((sample) => sample.pose.swing))).toBeLessThan(-0.4);
    // The feet are held on the ground as the body leaves it, then let go.
    const firstAir = samples.find((sample) => sample.state === 'air');
    expect(firstAir?.pose.pin).toBeGreaterThan(0.9);
    const later = samples.find((sample) => sample.state === 'air' && sample.height > 0.25);
    expect(later?.pose.pin).toBe(0);
    expect(later?.pose.crouch).toBe(0);
    // The arms are forward and up by then.
    expect(later?.pose.swing).toBeGreaterThan(0.5);
  });

  it('draws the knees up most around the top of the arc and reaches for the ground before touchdown', () => {
    const samples = simulate({});
    const air = samples.filter((sample) => sample.state === 'air');
    let top = air[0];
    for (const sample of air) if (top === undefined || sample.height > top.height) top = sample;
    expect(top).toBeDefined();
    if (top === undefined) return;
    expect(top.pose.lift).toBeGreaterThan(0.1);
    // Just before the touchdown the legs are long again (within 1 cm of the clip's stance).
    const lastAir = air[air.length - 1];
    expect(lastAir?.pose.lift).toBeLessThan(0.01);
    // The toes are nearly flat there, so the soles meet the ground.
    expect(lastAir?.pose.toe).toBeLessThan(0.12);
  });

  it('follows the real vertical speed: a longer rise keeps the legs drawn up longer', () => {
    const motion = new JumpMotion();
    const facts: Writable<JumpFacts> = {
      enabled: true,
      phase: 'air',
      jumped: true,
      fallSpeed: 0,
      grounded: false,
      landSpeed: 0,
      landings: 0,
      windup: 0.12,
      groundSpeed: 0,
    };
    // At the top (no vertical speed) the knees are up; well past it, coming down fast, not.
    for (let index = 0; index < 40; index += 1) {
      facts.fallSpeed = (index % 2) * 1e-6;
      motion.update(facts, FRAME);
    }
    facts.fallSpeed = 0;
    const apex = motion.update(facts, FRAME).lift;
    facts.fallSpeed = JUMP_SPEED * 0.9;
    for (let index = 0; index < 30; index += 1) motion.update(facts, FRAME);
    const falling = motion.update(facts, FRAME).lift;
    expect(apex).toBeGreaterThan(0.1);
    expect(falling).toBeLessThan(apex / 4);
  });

  it('lands deeper the faster it comes down, and stands up again', () => {
    expect(landCrouch(1)).toBeLessThan(0.02);
    expect(landCrouch(JUMP_SPEED)).toBeGreaterThan(0.09);
    expect(landCrouch(JUMP_SPEED)).toBeLessThan(0.13);
    expect(landCrouch(Math.sqrt(2 * G * 1))).toBeGreaterThan(landCrouch(JUMP_SPEED) + 0.05);
    expect(landCrouch(20)).toBe(MAX_LAND_CROUCH);
    expect(landCrouch(Number.NaN)).toBe(0);

    const flat = simulate({});
    const drop = simulate({ jump: false, dropHeight: 1.4, seconds: 2.2 });
    const flatDepth = peak(flat, 'crouch', 'land');
    const dropDepth = peak(drop, 'crouch', 'land');
    expect(flatDepth).toBeGreaterThan(0.08);
    expect(dropDepth).toBeGreaterThan(flatDepth + 0.04);
    // Over in about half a second, back at rest.
    const end = flat[flat.length - 1];
    expect(end?.state).toBe('rest');
    expect(end?.pose.active).toBe(false);
    for (const key of CHANNELS) expect(end?.pose[key]).toBe(0);
  });

  it('keeps the drop going at the touchdown speed and stops it evenly', () => {
    const speed = 4.4;
    const depth = landCrouch(speed);
    const timing = landTiming(depth, speed);
    const early = landCurve(0.004, depth, timing) / 0.004;
    expect(early).toBeGreaterThan(speed * 0.9);
    expect(early).toBeLessThan(speed * 1.1);
    expect(landCurve(timing.down, depth, timing)).toBeCloseTo(depth, 6);
    expect(landCurve(landLength(timing), depth, timing)).toBeCloseTo(0, 6);
    // Harder landings rest longer at the bottom and take longer to stand up.
    const hard = landTiming(landCrouch(7), 7);
    expect(hard.hold).toBeGreaterThan(timing.hold);
    expect(hard.up).toBeGreaterThan(timing.up);
  });

  it('never snaps: every channel moves smoothly from frame to frame', () => {
    for (const samples of [
      simulate({}),
      simulate({ groundSpeed: 3.8, windup: 0.08 }),
      simulate({ jump: false, dropHeight: 1.4, seconds: 2.2 }),
      simulate({ enabledUntil: 0.3 }),
    ]) {
      for (let index = 1; index < samples.length; index += 1) {
        const a = samples[index - 1]?.pose;
        const b = samples[index]?.pose;
        if (a === undefined || b === undefined) continue;
        // At 120 frames a second: the hips go on down at most at the touchdown speed (5.2 m/s
        // after the 1.4 m drop, 4.3 cm a frame), every angle at most 0.12 rad a frame.
        expect(Math.abs(b.crouch - a.crouch)).toBeLessThan(0.05);
        expect(Math.abs(b.lift - a.lift)).toBeLessThan(0.03);
        for (const key of ['tilt', 'lean', 'toe', 'swing', 'spread', 'elbow'] as const) {
          expect(Math.abs(b[key] - a[key]), `${key} at ${samples[index]?.time}`).toBeLessThan(0.12);
        }
      }
    }
  });

  it('keeps the run in a running jump: the gait holds its stride in the air, the trunk leans on', () => {
    const run = simulate({ groundSpeed: 3.8, windup: 0.08 });
    const stand = simulate({});
    const runAir = run.filter((sample) => sample.state === 'air');
    expect(runAir.every((sample) => sample.pose.holdGait && sample.pose.gaitBase === true)).toBe(
      true,
    );
    expect(stand.every((sample) => !sample.pose.holdGait && sample.pose.gaitBase !== true)).toBe(
      true,
    );
    // Leaning into the run, a shallower crouch before the takeoff and at the landing.
    expect(peak(run, 'lean', 'air')).toBeGreaterThan(peak(stand, 'lean', 'air') + 0.1);
    expect(peak(run, 'crouch', 'windup')).toBeLessThan(peak(stand, 'crouch', 'windup'));
    expect(peak(run, 'crouch', 'land')).toBeLessThan(peak(stand, 'crouch', 'land'));
    // Back on the ground the gait runs on.
    expect(run.filter((sample) => sample.state === 'land').some((s) => s.pose.holdGait)).toBe(
      false,
    );
  });

  it('shows the fall after walking off an edge, not on a kerb', () => {
    const drop = simulate({ jump: false, dropHeight: 1.4, seconds: 2.2 });
    const firstAir = drop.find((sample) => sample.state === 'air');
    expect(firstAir).toBeDefined();
    // From the moment the body falls faster than a kerb's step (before the physics' fall phase).
    expect(firstAir?.phase).toBe('ground');
    expect(drop.some((sample) => sample.state === 'land')).toBe(true);
    // A step down 10 cm: under the fall speed, no pose at all.
    const kerb = simulate({ jump: false, dropHeight: 0.1 });
    expect(Math.sqrt(2 * G * 0.1)).toBeLessThan(FALL_POSE_SPEED);
    expect(kerb.every((sample) => sample.state === 'rest')).toBe(true);
  });

  it('eases back to rest when the jump pose stops being allowed', () => {
    const samples = simulate({ enabledUntil: 0.3, seconds: 1 });
    const end = samples[samples.length - 1];
    expect(end?.state).toBe('rest');
    expect(end?.pose.active).toBe(false);
    expect(end?.pose.holdGait).toBe(false);
  });

  it('stands up when the body is set down elsewhere in the air (a respawn or a fast travel)', () => {
    const motion = new JumpMotion();
    const facts: Writable<JumpFacts> = {
      enabled: true,
      phase: 'ground',
      jumped: false,
      fallSpeed: 0,
      grounded: true,
      landSpeed: 0,
      landings: 5,
      windup: 0.12,
      groundSpeed: 1.4,
    };
    motion.update(facts, FRAME);
    // Falling off an edge, then stood up somewhere else: `Jump.reset` keeps the touchdown count,
    // and standing on ground the rig reports one step of gravity as the speed down.
    facts.grounded = false;
    facts.fallSpeed = 4;
    facts.phase = 'air';
    for (let time = 0; time < 0.3; time += FRAME) motion.update(facts, FRAME);
    expect(motion.state).toBe('air');
    facts.phase = 'ground';
    facts.grounded = true;
    facts.fallSpeed = G * STEP;
    for (let time = 0; time < 1; time += FRAME) motion.update(facts, FRAME);
    expect(motion.state).toBe('rest');
    expect(motion.pose.active).toBe(false);
    expect(motion.pose.holdGait).toBe(false);
    expect(motion.pose.lift).toBe(0);
  });

  it('never gives NaN, whatever the physics hands it', () => {
    const motion = new JumpMotion();
    const facts: Writable<JumpFacts> = {
      enabled: true,
      phase: 'windup',
      jumped: false,
      fallSpeed: Number.NaN,
      grounded: true,
      landSpeed: Number.NaN,
      landings: 0,
      windup: Number.NaN,
      groundSpeed: Number.POSITIVE_INFINITY,
    };
    const phases: JumpFacts['phase'][] = ['windup', 'air', 'land', 'ground', 'air', 'windup'];
    for (const [index, phase] of phases.entries()) {
      facts.phase = phase;
      facts.landings = index;
      for (const delta of [0, Number.NaN, -1, 1e-6, FRAME, 5]) {
        const pose = motion.update(facts, delta);
        for (const key of CHANNELS) expect(Number.isFinite(pose[key])).toBe(true);
      }
    }
  });
});
