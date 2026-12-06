import { describe, expect, it } from 'vitest';

import { SPECIES_TRAITS } from '../../entities/animals/species.ts';
import {
  HARD_LAUNCH_SPEED,
  HURT_LIMP,
  HURT_MAX_SECONDS,
  HURT_WELL,
  HURT_WHIMPER,
  MAX_STUN_SECONDS,
  SEVERITY_PLANS,
  clearHurt,
  cowerAmount,
  createHurt,
  flightLift,
  flutterAmount,
  hurtPace,
  hurtUp,
  isWary,
  limpAmount,
  limpSeconds,
  runSeconds,
  severityOf,
  shapeKnock,
  startHurt,
  stepHurt,
  worse,
  type Hurt,
} from './animal-hurt.ts';
import { createHitOutcome, createKnock, startKnock, stunSeconds } from './animal-knock.ts';

const HALF = (): number => 0.5;
const STEP = 1 / 60;

/** Steps the hurt for `seconds`, collecting the events. */
function run(hurt: Hurt, seconds: number): number[] {
  const events: number[] = [];
  for (let time = 0; time < seconds - 1e-9; time += STEP) {
    const fired = stepHurt(hurt, STEP, HALF);
    if (fired !== 0) events.push(fired);
  }
  return events;
}

function count(events: readonly number[], bit: number): number {
  return events.filter((event) => (event & bit) !== 0).length;
}

describe('the severity of a hit', () => {
  it('grows with the impact: a stagger or a brace is light, a throw medium, a hard throw hard', () => {
    expect(severityOf({ kind: 'none', launch: 0 })).toBeUndefined();
    expect(severityOf({ kind: 'stagger', launch: 1.2 })).toBe('light');
    expect(severityOf({ kind: 'brace', launch: 0.4 })).toBe('light');
    expect(severityOf({ kind: 'tumble', launch: 5 })).toBe('medium');
    expect(severityOf({ kind: 'tumble', launch: HARD_LAUNCH_SPEED - 0.01 })).toBe('medium');
    expect(severityOf({ kind: 'tumble', launch: HARD_LAUNCH_SPEED })).toBe('hard');
    expect(worse('light', 'hard')).toBe('hard');
    expect(worse('hard', 'light')).toBe('hard');
    expect(worse('medium', undefined)).toBe('medium');
  });

  it('plans longer and worse hurts for harder hits', () => {
    const { light, medium, hard } = SEVERITY_PLANS;
    expect(light.limp).toBeLessThan(medium.limp);
    expect(medium.limp).toBeLessThan(hard.limp);
    expect(light.limpAmount).toBeLessThan(medium.limpAmount);
    expect(medium.limpAmount).toBeLessThan(hard.limpAmount);
    expect(hard.limpPace).toBeLessThan(medium.limpPace);
    expect(light.struggles).toBe(0);
    expect(hard.struggles).toBeGreaterThan(medium.struggles);
    expect(hard.recover).toBeGreaterThan(medium.recover);
    expect(light.whimper[1]).toBe(0);
    expect(medium.whimper[1]).toBeGreaterThan(0);
  });

  it('keeps a harder hit down longer, never past the longest stun', () => {
    const outcome = createHitOutcome();
    outcome.kind = 'tumble';
    outcome.launch = 6;
    outcome.vy = 1;
    const medium = createKnock();
    startKnock(medium, 0, outcome, { x: 0, y: 0, z: 0, heading: 0 }, 0, -2, HALF);
    shapeKnock(medium, 'medium');
    expect(medium.stun).toBeGreaterThanOrEqual(SEVERITY_PLANS.medium.stunMin);
    expect(medium.recover).toBe(SEVERITY_PLANS.medium.recover);
    expect(medium.struggles).toBe(1);
    const hard = createKnock();
    outcome.launch = 20;
    startKnock(hard, 0, outcome, { x: 0, y: 0, z: 0, heading: 0 }, 0, -2, HALF);
    shapeKnock(hard, 'hard');
    expect(hard.stun).toBeGreaterThan(medium.stun);
    expect(hard.stun).toBeGreaterThan(stunSeconds(20));
    expect(hard.stun).toBeLessThanOrEqual(MAX_STUN_SECONDS);
    expect(hard.struggles).toBe(2);
    // A stagger has no stun to shape.
    const light = createKnock();
    outcome.kind = 'stagger';
    startKnock(light, 0, outcome, { x: 0, y: 0, z: 0, heading: 0 }, 0, -2, HALF);
    shapeKnock(light, 'light');
    expect(light.stun).toBe(0);
  });
});

describe('a hurt animal over time', () => {
  it('flinches at a light hit, bolts, limps a little, stays wary, then is well', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'light', HALF);
    expect(hurt.stage).toBe('down');
    expect(hurt.flinch).toBeGreaterThan(0);
    expect(cowerAmount(hurt)).toBe(1);
    // The knock (a stagger) plays out; the hurt waits for it.
    expect(run(hurt, 2)).toEqual([]);
    expect(hurt.stage).toBe('down');
    hurtUp(hurt);
    expect(hurt.stage).toBe('run');
    expect(limpAmount(hurt)).toBeGreaterThan(0);
    const events = run(hurt, SEVERITY_PLANS.light.run + 0.05);
    expect(count(events, HURT_LIMP)).toBe(1);
    expect(hurt.stage).toBe('limp');
    expect(limpAmount(hurt)).toBeCloseTo(SEVERITY_PLANS.light.limpAmount, 5);
    run(hurt, SEVERITY_PLANS.light.limp + 0.05);
    expect(hurt.stage).toBe('wary');
    expect(limpAmount(hurt)).toBe(0);
    expect(isWary(hurt)).toBe(true);
    const later = run(hurt, SEVERITY_PLANS.light.wary + 0.05);
    expect(count(later, HURT_WELL)).toBe(1);
    expect(hurt.stage).toBe('well');
    expect(isWary(hurt)).toBe(false);
    expect(cowerAmount(hurt)).toBe(0);
  });

  it('limps a medium hit off for several seconds with its head low, whimpering now and then', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'medium', HALF);
    hurtUp(hurt);
    // Knocked over, it gets up straight into the limp.
    expect(hurt.stage).toBe('limp');
    expect(limpSeconds(hurt)).toBeGreaterThanOrEqual(5);
    expect(cowerAmount(hurt)).toBeGreaterThan(0.8);
    const events = run(hurt, limpSeconds(hurt) + 0.05);
    expect(count(events, HURT_WHIMPER)).toBeGreaterThanOrEqual(1);
    expect(hurt.stage).toBe('wary');
  });

  it('whimpers while a hard hit keeps it down, and limps worst and longest', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'hard', HALF);
    const down = run(hurt, 3);
    expect(count(down, HURT_WHIMPER)).toBeGreaterThanOrEqual(1);
    hurtUp(hurt);
    expect(hurt.stage).toBe('limp');
    expect(limpAmount(hurt)).toBe(1);
    const limping = run(hurt, limpSeconds(hurt) + 0.05);
    expect(count(limping, HURT_WHIMPER)).toBeGreaterThanOrEqual(3);
  });

  it('fades the limp and its whimpers out at the end', () => {
    const hurt = createHurt();
    startHurt(hurt, 'cat', 'hard', HALF);
    hurtUp(hurt);
    const full = limpAmount(hurt);
    run(hurt, limpSeconds(hurt) * 0.9);
    expect(limpAmount(hurt)).toBeLessThan(full * 0.5);
    expect(limpAmount(hurt)).toBeGreaterThan(0);
  });

  it('never makes an animal less hurt with a second, softer hit', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'hard', HALF);
    const leg = hurt.leg;
    startHurt(hurt, 'dog', 'light', () => 0.99);
    expect(hurt.severity).toBe('hard');
    // The same sore leg.
    expect(hurt.leg).toBe(leg);
    // Hit again once wary, the new hit counts on its own.
    hurtUp(hurt);
    run(hurt, limpSeconds(hurt) + 0.1);
    expect(hurt.stage).toBe('wary');
    startHurt(hurt, 'dog', 'light', HALF);
    expect(hurt.severity).toBe('light');
  });

  it('always recovers, even when the knock never reports it up', () => {
    const hurt = createHurt();
    startHurt(hurt, 'deer', 'hard', HALF);
    const events = run(hurt, HURT_MAX_SECONDS + 1);
    expect(count(events, HURT_WELL)).toBe(1);
    expect(hurt.stage).toBe('well');
    expect(hurt.severity).toBeUndefined();
    expect(stepHurt(hurt, 1, HALF)).toBe(0);
  });

  it('ignores a broken time step', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'medium', HALF);
    hurtUp(hurt);
    stepHurt(hurt, Number.NaN, HALF);
    stepHurt(hurt, -5, HALF);
    expect(hurt.time).toBe(0);
    clearHurt(hurt);
    expect(hurt.stage).toBe('well');
  });
});

describe('the pace of a hurt animal', () => {
  it('limps slower than it walks after a hard hit, and gets its pace back as the limp fades', () => {
    const traits = SPECIES_TRAITS.dog;
    const hurt = createHurt();
    expect(hurtPace(hurt, traits)).toEqual({ walk: traits.walkSpeed, flee: traits.fleeSpeed });
    startHurt(hurt, 'dog', 'hard', HALF);
    hurtUp(hurt);
    const start = hurtPace(hurt, traits);
    expect(start.walk).toBeLessThan(traits.walkSpeed);
    expect(start.flee).toBeLessThan(traits.fleeSpeed * 0.5);
    run(hurt, limpSeconds(hurt) * 0.95);
    const late = hurtPace(hurt, traits);
    expect(late.flee).toBeGreaterThan(start.flee);
    run(hurt, limpSeconds(hurt));
    expect(hurtPace(hurt, traits).flee).toBe(traits.fleeSpeed);
  });
});

describe('a hurt bird', () => {
  it('flutters while down, then flies off in unsteady hops instead of limping', () => {
    const hurt = createHurt();
    startHurt(hurt, 'chicken', 'medium', HALF);
    expect(hurt.bird).toBe(true);
    expect(flutterAmount(hurt)).toBe(1);
    hurtUp(hurt);
    expect(hurt.stage).toBe('run');
    expect(limpSeconds(hurt)).toBe(0);
    expect(limpAmount(hurt)).toBe(0);
    const heights: number[] = [];
    const events: number[] = [];
    for (let time = 0; time < runSeconds(hurt) - 0.02; time += STEP) {
      heights.push(flightLift(hurt, SPECIES_TRAITS.chicken.hopMeters));
      const fired = stepHurt(hurt, STEP, HALF);
      if (fired !== 0) events.push(fired);
    }
    // Hops: up and down again more than once, and never under the ground.
    const peaks = heights.filter(
      (height, index) =>
        index > 0 && height > (heights[index - 1] ?? 0) && height >= (heights[index + 1] ?? 0),
    );
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...heights)).toBeGreaterThan(0.1);
    // A distress call on the way.
    expect(count(events, HURT_WHIMPER)).toBeGreaterThanOrEqual(1);
    run(hurt, 0.1);
    expect(hurt.stage).toBe('wary');
    expect(flightLift(hurt, SPECIES_TRAITS.chicken.hopMeters)).toBe(0);
  });

  it('never lifts a mammal', () => {
    const hurt = createHurt();
    startHurt(hurt, 'dog', 'light', HALF);
    hurtUp(hurt);
    expect(flightLift(hurt, 0.5)).toBe(0);
    expect(flutterAmount(hurt)).toBe(0);
  });
});
