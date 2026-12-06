import { afterEach, describe, expect, it, vi } from 'vitest';

import { pointerDevice, useInputDeviceStore } from '../../state/input-device-store.ts';
import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { useFishingStore } from '../fishing/fishing-store.ts';
import { pollPads, type PadState } from './gamepad.ts';
import { GAMEPAD_SINK, handleKeyDown, listenForInput, onAction, releaseAll } from './input.ts';

/**
 * Bug 90: the pad's fish button (the left bumper) fires the same action as the fish key (T),
 * so both reach the one handler of the fishing director, and the prompts follow the device the
 * player last played with.
 */

/** A standard pad at rest with 17 buttons, with the given buttons pressed. */
function pad(pressed: readonly number[] = [], axes: readonly number[] = [0, 0, 0, 0]): PadState {
  return {
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => {
      const down = pressed.includes(index);
      return { pressed: down, value: down ? 1 : 0 };
    }),
  };
}

function recorder(): { fired: string[]; stop: () => void } {
  const fired: string[] = [];
  const stops = (['ready', 'magnet', 'close', 'interact'] as const).map((action) =>
    onAction(action, () => {
      fired.push(action);
    }),
  );
  return {
    fired,
    stop: () => {
      for (const stop of stops) stop();
    },
  };
}

afterEach(() => {
  releaseAll();
  useFishingStore.setState({ lakeId: undefined });
  useInputDeviceStore.setState({ device: 'keyboard' });
});

describe('the pad fish button', () => {
  it('fires the fish action of T from the left bumper in the world', () => {
    const { fired, stop } = recorder();
    handleKeyDown(new KeyboardEvent('keydown', { code: 'KeyT' }), DEFAULT_BINDINGS);
    pollPads([pad([4])], new Map(), { x: 0, y: 0 }, GAMEPAD_SINK);
    expect(fired).toEqual(['ready', 'ready']);
    stop();
  });

  it('changes the magnet from the left bumper while fishing, and B leaves as Escape does', () => {
    useFishingStore.setState({ lakeId: 1 });
    const { fired, stop } = recorder();
    const first = pollPads([pad([4])], new Map(), { x: 0, y: 0 }, GAMEPAD_SINK);
    pollPads([pad([4, 1])], first.presses, first.move, GAMEPAD_SINK);
    handleKeyDown(new KeyboardEvent('keydown', { code: 'Escape' }), DEFAULT_BINDINGS);
    expect(fired).toEqual(['magnet', 'close', 'close']);
    stop();
  });

  it('keeps A on interact, apart from the fish button', () => {
    const { fired, stop } = recorder();
    pollPads([pad([0])], new Map(), { x: 0, y: 0 }, GAMEPAD_SINK);
    expect(fired).toEqual(['interact']);
    stop();
  });
});

describe('the device of the prompts', () => {
  it('becomes the pad on a press or a push, and the keyboard again on a key or a click', () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as const,
      pointerLockElement: null,
    });
    const stopListening = listenForInput({ window: win, document: doc }, () => DEFAULT_BINDINGS);
    const stopActions = onAction('ready', vi.fn());

    pollPads([pad([4])], new Map(), { x: 0, y: 0 }, GAMEPAD_SINK);
    expect(useInputDeviceStore.getState().device).toBe('gamepad');

    win.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(useInputDeviceStore.getState().device).toBe('keyboard');

    pollPads([pad([], [0, -1, 0, 0])], new Map(), { x: 0, y: 0 }, GAMEPAD_SINK);
    expect(useInputDeviceStore.getState().device).toBe('gamepad');

    // A mouse moved on the desk keeps the pad's prompts; a click hands them back.
    win.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
    expect(useInputDeviceStore.getState().device).toBe('gamepad');
    win.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
    expect(useInputDeviceStore.getState().device).toBe('keyboard');
    win.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
    expect(useInputDeviceStore.getState().device).toBe('touch');

    stopActions();
    stopListening();
  });

  it('reads a finger or a pen as touch and a mouse as the keyboard', () => {
    expect(pointerDevice('touch')).toBe('touch');
    expect(pointerDevice('pen')).toBe('touch');
    expect(pointerDevice('mouse')).toBe('keyboard');
  });
});
