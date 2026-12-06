import { describe, expect, it } from 'vitest';

import { createFirmGround, noteFirmGround, walkRescue } from './walk-rescue.ts';

const APPROACH = { x: -200, z: 900 };

describe('where a player without ground under it goes', () => {
  it('goes to the nearest dry footing around where it stands', () => {
    const firm = createFirmGround();
    noteFirmGround(firm, { x: 30, y: 1.2, z: 0 }, true, true);
    // Dry land starts 3 m east of the player.
    const out = walkRescue({ x: 0, z: 0 }, (x) => x >= 3, firm, APPROACH);
    expect(out.x).toBeGreaterThanOrEqual(3);
    expect(Math.hypot(out.x, out.z)).toBeLessThan(3.6);
    expect(out.y).toBeUndefined();
  });

  it('goes back to the last firm ground when no dry footing is near, not to the approach', () => {
    const firm = createFirmGround();
    noteFirmGround(firm, { x: 50, y: 1.4, z: -8 }, true, true);
    const out = walkRescue({ x: 0, z: 0 }, () => false, firm, APPROACH);
    expect(out).toEqual({ x: 50, z: -8, y: 1.4 });
  });

  it('keeps the approach as the last resort', () => {
    const out = walkRescue({ x: 0, z: 0 }, () => false, createFirmGround(), APPROACH);
    expect(out).toEqual({ ...APPROACH, y: undefined });
  });

  it('notes only dry, grounded footing', () => {
    const firm = createFirmGround();
    noteFirmGround(firm, { x: 1, y: 0, z: 1 }, false, true);
    noteFirmGround(firm, { x: 2, y: 0, z: 2 }, true, false);
    expect(firm.known).toBe(false);
    noteFirmGround(firm, { x: 3, y: 0.5, z: 3 }, true, true);
    expect(firm).toEqual({ x: 3, y: 0.5, z: 3, known: true });
  });
});
