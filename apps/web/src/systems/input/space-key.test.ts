import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { handleKeyDown, handleKeyUp, onHeldPress, releaseAll, setHeldFrom } from './input.ts';
import { spaceAction, strokeWater, type SpaceContext } from './space-key.ts';

const ON_FOOT: SpaceContext = {
  driving: false,
  fishing: false,
  onFoot: true,
  busy: false,
  water: 'dry',
  climbing: false,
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

  it('fishes only while fishing, before everything else', () => {
    expect(spaceAction({ ...ON_FOOT, fishing: true })).toBe('fishing');
    expect(spaceAction({ ...ON_FOOT, fishing: true, driving: true, canClimb: true })).toBe(
      'fishing',
    );
  });

  it('jumps on the shore and wading, never taken by the fish prompt (bug 137)', () => {
    // On the bank next to the water, ankle deep, and wading up to the hips: the feet on the bed.
    for (const water of ['dry', 'shallow', 'wade'] as const) {
      expect(spaceAction({ ...ON_FOOT, water })).toBe('jump');
    }
    // The fish prompt is no input of Space: only fishing itself is.
    expect(spaceAction(ON_FOOT)).toBe('jump');
  });

  it('brakes at the wheel, before any climb or jump', () => {
    expect(spaceAction({ ...ON_FOOT, onFoot: false, driving: true })).toBe('brake');
    expect(spaceAction({ ...ON_FOOT, driving: true, canClimb: true })).toBe('brake');
    // Getting in or out keeps the vehicle still by itself.
    expect(spaceAction({ ...ON_FOOT, onFoot: false, driving: true, busy: true })).toBe('none');
  });

  it('climbs out of the water at a ledge in reach, in any water', () => {
    for (const water of ['wade', 'deep', 'swim'] as const) {
      expect(spaceAction({ ...ON_FOOT, water, canClimb: true })).toBe('climb');
    }
  });

  it('strokes chest deep and swimming without a ledge, never nothing', () => {
    expect(spaceAction({ ...ON_FOOT, water: 'deep' })).toBe('stroke');
    expect(spaceAction({ ...ON_FOOT, water: 'swim' })).toBe('stroke');
    expect(strokeWater('swim')).toBe(true);
    expect(strokeWater('wade')).toBe(false);
  });

  it('does nothing behind a panel, at a counter, off foot, or while climbing out', () => {
    expect(spaceAction({ ...ON_FOOT, busy: true })).toBe('none');
    expect(spaceAction({ ...ON_FOOT, onFoot: false })).toBe('none');
    expect(spaceAction({ ...ON_FOOT, water: 'swim', climbing: true, canClimb: true })).toBe('none');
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
