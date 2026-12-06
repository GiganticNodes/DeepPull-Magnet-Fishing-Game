import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { handleKeyDown, handleKeyUp, onHeldPress, releaseAll, setHeldFrom } from './input.ts';
import { spaceAction, type SpaceContext } from './space-key.ts';

const ON_FOOT: SpaceContext = {
  driving: false,
  fishing: false,
  atSpot: false,
  onFoot: true,
  busy: false,
  inWater: false,
  canClimb: false,
};

function key(type: 'down' | 'up', code: string, repeat = false): void {
  const event = new KeyboardEvent(type === 'down' ? 'keydown' : 'keyup', { code, repeat });
  if (type === 'down') handleKeyDown(event, DEFAULT_BINDINGS);
  else handleKeyUp(event);
}

afterEach(() => {
  releaseAll();
});

describe('what Space does', () => {
  it('is Space by default, shared by the throw, the brakes, the climb, and the jump', () => {
    expect(DEFAULT_BINDINGS.throw).toEqual(['Space']);
  });

  it('fishes first: while fishing, and at a fishing spot', () => {
    expect(spaceAction({ ...ON_FOOT, fishing: true })).toBe('fishing');
    expect(spaceAction({ ...ON_FOOT, atSpot: true })).toBe('fishing');
    // Fishing wins over everything else that could hold at the same time.
    expect(spaceAction({ ...ON_FOOT, fishing: true, driving: true, canClimb: true })).toBe(
      'fishing',
    );
  });

  it('brakes at the wheel, before any climb or jump', () => {
    expect(spaceAction({ ...ON_FOOT, onFoot: false, driving: true })).toBe('brake');
    expect(spaceAction({ ...ON_FOOT, driving: true, canClimb: true })).toBe('brake');
    // Getting in or out keeps the vehicle still by itself.
    expect(spaceAction({ ...ON_FOOT, onFoot: false, driving: true, busy: true })).toBe('none');
  });

  it('climbs out of the water at a ledge in reach, and never jumps in deep water', () => {
    expect(spaceAction({ ...ON_FOOT, inWater: true, canClimb: true })).toBe('climb');
    expect(spaceAction({ ...ON_FOOT, inWater: true })).toBe('none');
    // A spot's prompt never shows in the water; if it did, the climb still comes first.
    expect(spaceAction({ ...ON_FOOT, inWater: true, atSpot: true, canClimb: true })).toBe('climb');
  });

  it('jumps on foot otherwise, and does nothing behind a panel, at a counter, or off foot', () => {
    expect(spaceAction(ON_FOOT)).toBe('jump');
    expect(spaceAction({ ...ON_FOOT, busy: true })).toBe('none');
    expect(spaceAction({ ...ON_FOOT, onFoot: false })).toBe('none');
  });
});

describe('presses of a held action', () => {
  it('fires once per press of Space, never for key repeats', () => {
    let presses = 0;
    const stop = onHeldPress('throw', () => {
      presses += 1;
    });
    key('down', 'Space');
    key('down', 'Space', true);
    key('down', 'Space', true);
    key('up', 'Space');
    key('down', 'Space');
    key('up', 'Space');
    expect(presses).toBe(2);
    stop();
    key('down', 'Space');
    expect(presses).toBe(2);
  });

  it('fires for a pad or touch press that goes down, not for one already held', () => {
    let presses = 0;
    const stop = onHeldPress('throw', () => {
      presses += 1;
    });
    setHeldFrom('gamepad', 'throw', true);
    setHeldFrom('gamepad', 'throw', true);
    setHeldFrom('touch', 'throw', true);
    setHeldFrom('gamepad', 'throw', false);
    setHeldFrom('gamepad', 'throw', true);
    expect(presses).toBe(3);
    stop();
  });
});
