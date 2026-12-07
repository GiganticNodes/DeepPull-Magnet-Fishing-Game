import { describe, expect, it } from 'vitest';

import { GRAVITY } from '../../entities/player/on-foot.ts';
import {
  AIR_ACCELERATION,
  BUFFER_SECONDS,
  COYOTE_SECONDS,
  FALL_CLIP_AFTER,
  HOP_HEIGHT,
  HOP_SPEED,
  JUMP_HEIGHT,
  JUMP_SPEED,
  LAND_SECONDS,
  RUN_WINDUP_SECONDS,
  WINDUP_SECONDS,
  Jump,
  airVelocity,
  landingImpact,
  landingPace,
  playerJump,
} from './jump.ts';

const STEP = 1 / 60;

/**
 * A body on flat ground with the walk's gravity, stepped the way the on foot rig steps it: the
 * jump's `begin`, gravity, the move (the ground stops the fall at 0), and `settle`.
 */
class Body {
  y = 0;
  fall = 0;
  readonly jump = new Jump();
  /** The highest the feet went, in meters over the ground. */
  peak = 0;
  ground: (x: number) => number = () => 0;
  x = 0;
  vx = 0;

  step(allowed = true): number {
    const launch = this.jump.begin(STEP, allowed);
    if (launch > 0) this.fall = -launch;
    this.fall = Math.min(this.fall + GRAVITY * STEP, 30);
    const descent = this.fall;
    this.x += this.vx * STEP;
    let y = this.y - this.fall * STEP;
    const floor = this.ground(this.x);
    const grounded = y <= floor + 1e-9;
    if (grounded) {
      y = floor;
      if (this.fall > 0) this.fall = 0;
    }
    this.y = y;
    this.peak = Math.max(this.peak, y - floor);
    this.jump.settle(grounded && descent >= 0, descent);
    return launch;
  }

  run(seconds: number, allowed = true): number {
    let launches = 0;
    for (let index = 0; index < Math.round(seconds / STEP); index += 1) {
      if (this.step(allowed) > 0) launches += 1;
    }
    return launches;
  }
}

describe('the jump', () => {
  it('clears about 0.45 m: a grounded human jump, not an arcade hop', () => {
    expect(JUMP_HEIGHT).toBeGreaterThanOrEqual(0.4);
    expect(JUMP_HEIGHT).toBeLessThanOrEqual(0.5);
    expect((JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY)).toBeCloseTo(JUMP_HEIGHT, 6);
    const body = new Body();
    body.run(0.2);
    body.jump.press();
    expect(body.run(1.5)).toBe(1);
    // The stepped arc reaches the height within a step's worth of rise.
    expect(body.peak).toBeGreaterThan(JUMP_HEIGHT - 0.05);
    expect(body.peak).toBeLessThan(JUMP_HEIGHT + 0.01);
    expect(body.jump.phase).toBe('ground');
  });

  it('loads the legs for a short wind-up before leaving the ground', () => {
    const body = new Body();
    body.run(0.1);
    body.jump.press();
    let steps = 0;
    while (body.step() === 0) {
      steps += 1;
      expect(body.jump.phase).toBe('windup');
      expect(body.y).toBe(0);
      expect(steps).toBeLessThan(30);
    }
    expect(steps * STEP).toBeGreaterThanOrEqual(WINDUP_SECONDS - STEP - 1e-9);
    expect(steps * STEP).toBeLessThanOrEqual(WINDUP_SECONDS + 1e-9);
    expect(body.jump.phase).toBe('air');
  });

  it('flies about six tenths of a second and lands with a short recovery', () => {
    const body = new Body();
    body.run(0.1);
    body.jump.press();
    let air = 0;
    let landed = -1;
    for (let index = 0; index < 120; index += 1) {
      body.step();
      if (body.jump.phase === 'air') air += STEP;
      if (body.jump.phase === 'land' && landed < 0) landed = index;
    }
    expect(air).toBeGreaterThan(0.55);
    expect(air).toBeLessThan(0.66);
    expect(landed).toBeGreaterThan(0);
    // A jump on the spot lands lightly: the pace barely dips.
    expect(landingImpact(JUMP_SPEED)).toBe(0);
    expect(landingPace(0, 0)).toBeGreaterThan(0.85);
    expect(landingPace(LAND_SECONDS, 0)).toBe(1);
    expect(landingPace(0, 1)).toBeLessThan(0.4);
  });

  it('never jumps twice before the feet are back on the ground', () => {
    const body = new Body();
    body.run(0.1);
    body.jump.press();
    expect(body.run(0.3)).toBe(1);
    // Presses in the air, early and late in the arc.
    body.jump.press();
    body.run(0.05);
    body.jump.press();
    const launches = body.run(0.08);
    expect(launches).toBe(0);
    expect(body.jump.phase).toBe('air');
  });

  it('still jumps just after walking off an edge (coyote time), not later', () => {
    const late = new Body();
    late.ground = (x) => (x < 1 ? 0 : -3);
    late.vx = 2;
    late.y = 0;
    // Walk to the edge and a little past it.
    while (late.x < 1) late.step();
    late.run(COYOTE_SECONDS * 0.5);
    late.jump.press();
    expect(late.step()).toBeCloseTo(JUMP_SPEED, 9);

    const tooLate = new Body();
    tooLate.ground = (x) => (x < 1 ? 0 : -3);
    tooLate.vx = 2;
    while (tooLate.x < 1) tooLate.step();
    tooLate.run(COYOTE_SECONDS + 0.05);
    tooLate.jump.press();
    expect(tooLate.run(0.2)).toBe(0);
  });

  it('jumps on touching down when pressed just before (the buffer), not long before', () => {
    const body = new Body();
    body.y = 0.5;
    // Falling onto the ground from half a meter: about 0.32 s.
    let index = 0;
    while (body.y > 0.05 && index < 120) {
      body.step();
      index += 1;
    }
    body.jump.press();
    expect(body.run(BUFFER_SECONDS + WINDUP_SECONDS + 0.1)).toBe(1);

    const early = new Body();
    early.y = 4;
    // Off the ground for longer than the coyote time, then a press over a second before landing.
    early.run(0.2);
    early.jump.press();
    // Over a second of fall: the press has long expired.
    expect(early.run(1)).toBe(0);
    expect(early.run(0.3)).toBe(0);
  });

  it('drops a press and calls off a wind-up where no jump may start', () => {
    const body = new Body();
    body.run(0.1);
    body.jump.press();
    body.step();
    expect(body.jump.phase).toBe('windup');
    expect(body.run(0.3, false)).toBe(0);
    expect(body.jump.phase).toBe('ground');
    expect(body.run(0.3)).toBe(0);
  });

  it('shows the fall after a drop longer than a kerb, and never on a kerb', () => {
    const kerb = new Body();
    kerb.ground = (x) => (x < 1 ? 0.15 : 0);
    kerb.y = 0.15;
    kerb.vx = 1.5;
    for (let index = 0; index < 90; index += 1) {
      kerb.step();
      expect(kerb.jump.phase).toBe('ground');
    }
    const ledge = new Body();
    ledge.ground = (x) => (x < 1 ? 2 : 0);
    ledge.y = 2;
    ledge.vx = 1.5;
    const phases = new Set<string>();
    for (let index = 0; index < 120; index += 1) {
      ledge.step();
      phases.add(ledge.jump.phase);
    }
    expect(phases).toContain('air');
    expect(phases).toContain('land');
    expect(FALL_CLIP_AFTER).toBeGreaterThan(0.15);
  });

  it('steers only a little in the air', () => {
    const turned = airVelocity({ x: 3, z: 0 }, { x: 0, z: 3 }, 0.1);
    expect(Math.hypot(turned.x - 3, turned.z)).toBeCloseTo(AIR_ACCELERATION * 0.1, 9);
    expect(airVelocity({ x: 1, z: 0 }, { x: 1.1, z: 0 }, 0.1)).toEqual({ x: 1.1, z: 0 });
  });
});

describe('what the figure reads (`playerJump`)', () => {
  it('gives the real vertical speed, the ground, and one touchdown per landing', () => {
    const body = new Body();
    body.run(0.2);
    expect(playerJump.grounded).toBe(true);
    const before = playerJump.landings;
    body.jump.press();
    let rising = false;
    let falling = false;
    for (let index = 0; index < 60; index += 1) {
      body.step();
      if (playerJump.phase === 'air') {
        expect(playerJump.grounded).toBe(false);
        // The speed the body really moves with, not a clock.
        expect(playerJump.fallSpeed).toBeCloseTo(body.fall, 9);
        if (playerJump.fallSpeed < 0) rising = true;
        if (playerJump.fallSpeed > 0) falling = true;
      }
    }
    expect(rising && falling).toBe(true);
    expect(playerJump.landings).toBe(before + 1);
    // Back on flat ground at about the speed it left with.
    expect(playerJump.landSpeed).toBeGreaterThan(JUMP_SPEED - 0.2);
    expect(playerJump.landSpeed).toBeLessThan(JUMP_SPEED + 0.2);
    // Standing on, no new touchdown.
    body.run(0.5);
    expect(playerJump.landings).toBe(before + 1);
    // A reset never takes the count back.
    body.jump.reset();
    expect(playerJump.landings).toBe(before + 1);
  });

  it('takes a shorter wind-up out of a run', () => {
    expect(RUN_WINDUP_SECONDS).toBeLessThan(WINDUP_SECONDS);
    expect(WINDUP_SECONDS).toBeLessThanOrEqual(0.15);
    const windup = (moving: boolean) => {
      const body = new Body();
      body.run(0.1);
      body.jump.press('jump', moving);
      let steps = 0;
      while (body.step() === 0 && steps < 30) steps += 1;
      expect(playerJump.windup).toBe(moving ? RUN_WINDUP_SECONDS : WINDUP_SECONDS);
      return steps * STEP;
    };
    // Counted in whole physics steps, as the wind-up test above.
    for (const [moving, seconds] of [
      [false, WINDUP_SECONDS],
      [true, RUN_WINDUP_SECONDS],
    ] as const) {
      expect(windup(moving)).toBeGreaterThanOrEqual(seconds - STEP - 1e-9);
      expect(windup(moving)).toBeLessThanOrEqual(seconds + 1e-9);
    }
  });

  it('counts a touchdown off a drop without a jump, and none on a kerb', () => {
    const kerb = new Body();
    kerb.ground = (x) => (x < 1 ? 0.15 : 0);
    kerb.y = 0.15;
    kerb.vx = 1.5;
    kerb.run(0.1);
    const start = playerJump.landings;
    kerb.run(1.2);
    // The kerb is stepped down in one step of falling at most: at most one light touchdown.
    expect(playerJump.landings - start).toBeLessThanOrEqual(1);
    expect(playerJump.landSpeed).toBeLessThan(2);
    const ledge = new Body();
    ledge.ground = (x) => (x < 1 ? 1.4 : 0);
    ledge.y = 1.4;
    ledge.vx = 1.5;
    ledge.run(0.1);
    const before = playerJump.landings;
    ledge.run(2);
    expect(playerJump.landings).toBe(before + 1);
    expect(playerJump.landSpeed).toBeGreaterThan(Math.sqrt(2 * GRAVITY * 1.4) - 0.3);
  });
});

describe('the hop chest deep (bug 137)', () => {
  it('rises a low bob off the bed and keeps the wading clips', () => {
    expect(HOP_HEIGHT).toBeLessThan(JUMP_HEIGHT / 2);
    expect((HOP_SPEED * HOP_SPEED) / (2 * GRAVITY)).toBeCloseTo(HOP_HEIGHT, 6);
    const body = new Body();
    body.run(0.1);
    body.jump.press('hop');
    expect(body.run(1)).toBe(1);
    expect(body.peak).toBeGreaterThan(HOP_HEIGHT - 0.04);
    expect(body.peak).toBeLessThan(HOP_HEIGHT + 0.01);
    expect(body.jump.kind).toBe('hop');
    // The figure keeps its wading clips for a hop (`PlayerModel`: no jump pose for a hop).
    body.jump.press('hop');
    body.step();
    expect(playerJump.kind).toBe('hop');
  });

  it('jumps fully again after a hop, and shows the fall after a walk off a drop', () => {
    const body = new Body();
    body.run(0.1);
    body.jump.press('hop');
    body.run(1);
    body.jump.press();
    body.peak = 0;
    body.run(1.5);
    expect(body.jump.kind).toBe('jump');
    expect(body.peak).toBeGreaterThan(JUMP_HEIGHT - 0.05);
    body.jump.press('hop');
    body.run(1);
    // Off an edge after a hop: a fall of the jump kind, not a hop's bob.
    body.ground = (x) => (x > 0.05 ? -2 : 0);
    body.vx = 1;
    body.run(0.6);
    expect(playerJump.phase).toBe('air');
    expect(playerJump.jumped).toBe(false);
    expect(playerJump.kind).toBe('jump');
  });
});
