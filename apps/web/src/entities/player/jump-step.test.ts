import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { handleKeyDown, handleKeyUp, releaseAll } from '../../systems/input/input.ts';
import { HOP_SPEED, JUMP_SPEED, playerJump } from '../../systems/player/jump.ts';
import { playerWater, type WaterMode } from '../../systems/player/water-state.ts';
import { JumpStep } from './jump-step.ts';

/**
 * Space on foot at the water (bug 137): what a press does on the shore, wading, chest deep, and
 * swimming, and the splashes of a jump in water. The character controller is a stand-in that
 * only hears the snap to the ground.
 */

const STEP = 1 / 60;
const GRAVITY = 9.81;
const controller = {
  disableSnapToGround: () => undefined,
  enableSnapToGround: () => undefined,
} as unknown as Parameters<JumpStep['begin']>[0];

function pressSpace(): void {
  handleKeyDown(new KeyboardEvent('keydown', { code: 'Space' }), DEFAULT_BINDINGS);
  handleKeyUp(new KeyboardEvent('keyup', { code: 'Space' }));
}

/** Puts the player in water of `mode`, `immersion` meters over the feet (surface at 0). */
function stand(mode: WaterMode, immersion: number): void {
  playerWater.mode = mode;
  playerWater.immersion = mode === 'dry' ? 0 : immersion;
  playerWater.level = mode === 'dry' ? Number.NaN : 0;
  playerWater.climbSeconds = -1;
}

/** A press of Space and the steps after it, as the on foot rig runs them. */
function press(leap: JumpStep, canClimb = false) {
  const calls = { climb: 0, stroke: 0 };
  pressSpace();
  const action = leap.takePress(
    canClimb,
    () => {
      calls.climb += 1;
    },
    () => {
      calls.stroke += 1;
    },
  );
  return { action, calls };
}

/** Steps the body on a flat bed at `bedY` until it lands; returns the launch speed. */
function fly(leap: JumpStep, bedY: number): number {
  let y = bedY;
  let fall = 0;
  let launched = 0;
  for (let index = 0; index < 120; index += 1) {
    const launch = leap.begin(controller, STEP, { x: 2, y, z: 3 });
    if (launch > 0) {
      launched = launch;
      fall = -launch;
    }
    fall += GRAVITY * STEP;
    const descent = fall;
    y = Math.max(bedY, y - fall * STEP);
    const grounded = y <= bedY && descent >= 0;
    if (grounded) fall = 0;
    leap.settle(controller, grounded, descent, { x: 2, y, z: 3 });
    if (launched > 0 && leap.jump.phase === 'land') break;
  }
  return launched;
}

beforeEach(() => {
  useWorldStore.setState({ mode: 'onFoot', area: 2, focus: 'free' });
});

afterEach(() => {
  releaseAll();
  stand('dry', 0);
});

describe('Space on foot at the water', () => {
  it('jumps on dry ground by the water, with no splash', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('dry', 0);
    const splashes = playerWater.splashes;
    expect(press(leap).action).toBe('jump');
    expect(fly(leap, 0)).toBeCloseTo(JUMP_SPEED, 6);
    expect(playerJump.launchWet).toBe(false);
    expect(playerJump.landWet).toBe(false);
    expect(playerWater.splashes).toBe(splashes);
    stop();
  });

  it('jumps wading knee deep (the bug: it did nothing), splashing at take-off and landing', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('wade', 0.5);
    const splashes = playerWater.splashes;
    expect(press(leap).action).toBe('jump');
    expect(fly(leap, -0.5)).toBeCloseTo(JUMP_SPEED, 6);
    expect(playerJump.kind).toBe('jump');
    expect(playerJump.launchWet).toBe(true);
    expect(playerJump.landWet).toBe(true);
    expect(playerWater.splashes).toBe(splashes + 2);
    expect(playerWater.splashKind).toBe('jump');
    stop();
  });

  it('jumps ankle deep, and a body that rose clear of the water is back in it on landing', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('shallow', 0.15);
    expect(press(leap).action).toBe('jump');
    let y = -0.15;
    let fall = 0;
    let rose = false;
    for (let index = 0; index < 120 && leap.jump.phase !== 'land'; index += 1) {
      // The swim's step before the jump's: in flight it finds the feet over the surface, dry.
      if (y > 0) {
        playerWater.mode = 'dry';
        rose = true;
      }
      const up = leap.begin(controller, STEP, { x: 0, y, z: 0 });
      if (up > 0) fall = -up;
      fall += GRAVITY * STEP;
      const descent = fall;
      y = Math.max(-0.15, y - fall * STEP);
      const grounded = y <= -0.15 && descent >= 0;
      if (grounded) fall = 0;
      leap.settle(controller, grounded, descent, { x: 0, y, z: 0 });
    }
    expect(rose).toBe(true);
    expect(leap.jump.phase).toBe('land');
    expect(playerJump.landWet).toBe(true);
    // The swim's next step sees the body already in the water: no second splash for going in.
    expect(playerWater.mode).toBe('shallow');
    stop();
  });

  it('hops off the bed chest deep without a ledge, keeping the wading clips', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('deep', 1);
    const { action, calls } = press(leap);
    expect(action).toBe('stroke');
    expect(calls.stroke).toBe(0);
    expect(fly(leap, -1)).toBeCloseTo(HOP_SPEED, 6);
    expect(HOP_SPEED).toBeLessThan(JUMP_SPEED);
    expect(playerJump.kind).toBe('hop');
    stop();
  });

  it('strokes while swimming without a ledge, and climbs out where one is in reach', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('swim', 1.5);
    const swimming = press(leap);
    expect(swimming.action).toBe('stroke');
    expect(swimming.calls).toEqual({ climb: 0, stroke: 1 });
    const ledge = press(leap, true);
    expect(ledge.action).toBe('climb');
    expect(ledge.calls).toEqual({ climb: 1, stroke: 0 });
    stand('wade', 0.7);
    expect(press(leap, true).action).toBe('climb');
    stop();
  });

  it('leaves Space to fishing while the player fishes', () => {
    const leap = new JumpStep();
    const stop = leap.listen();
    stand('dry', 0);
    useWorldStore.setState({ focus: 'fishing' });
    expect(press(leap).action).toBe('fishing');
    expect(leap.begin(controller, STEP, { x: 0, y: 0, z: 0 })).toBe(0);
    expect(leap.jump.phase).toBe('ground');
    stop();
  });
});
