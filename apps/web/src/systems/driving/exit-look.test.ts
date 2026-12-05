import { describe, expect, it } from 'vitest';

import { HandedLook } from './exit-look.ts';

const FRAME = 1 / 175;
const RATE = 6;

describe('HandedLook', () => {
  it('looks exactly where the chase camera looked in the frame it takes over', () => {
    const look = new HandedLook();
    const aim = { x: -35.4, y: 1.45, z: -716.2 };
    const chaseLook = { x: -35.6, y: 1.2, z: -719.4 };
    look.take(chaseLook, aim);
    look.lookAt(aim, RATE, 0);
    expect(aim).toEqual(chaseLook);
  });

  it('turns to the player smoothly over the frames after it, then settles', () => {
    const look = new HandedLook();
    const player = { x: 0, y: 1.45, z: 0 };
    look.take({ x: 0.3, y: 1.1, z: -3 }, player);
    let before = { ...player, x: 0.3, y: 1.1, z: -3 };
    let frames = 0;
    while (look.active && frames < 1_000) {
      const aim = { ...player };
      look.lookAt(aim, RATE, FRAME);
      // Each frame moves the look point a small part of the way (no jump to the player).
      const step = Math.hypot(aim.x - before.x, aim.y - before.y, aim.z - before.z);
      expect(step).toBeLessThan(0.15);
      before = aim;
      frames += 1;
    }
    expect(look.active).toBe(false);
    // Within about a second and a half at the camera's own easing rate.
    expect(frames * FRAME).toBeLessThan(1.5);
    const aim = { ...player };
    look.lookAt(aim, RATE, FRAME);
    expect(aim).toEqual(player);
  });

  it('does nothing without a hand over, and forgets it when cleared', () => {
    const look = new HandedLook();
    const aim = { x: 1, y: 2, z: 3 };
    look.lookAt(aim, RATE, FRAME);
    expect(aim).toEqual({ x: 1, y: 2, z: 3 });
    look.take({ x: 5, y: 5, z: 5 }, aim);
    look.clear();
    look.lookAt(aim, RATE, 0);
    expect(aim).toEqual({ x: 1, y: 2, z: 3 });
  });
});
