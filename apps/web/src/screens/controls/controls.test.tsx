import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { useShoreStore } from '../../systems/fishing/shore-watch.ts';
import {
  handleKeyDown,
  isHeld,
  onAction,
  readMove,
  releaseAll,
} from '../../systems/input/input.ts';
import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { JOYSTICK_DEADZONE, JOYSTICK_RUN_REACH, readJoystick } from './joystick.ts';
import { TouchControls } from './TouchControls.tsx';

afterEach(() => {
  cleanup();
  releaseAll();
  vi.restoreAllMocks();
});

/** Makes the page report a touch screen, or a mouse. */
function pointer(coarse: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      Object.assign(new EventTarget(), {
        matches: coarse && query === '(pointer: coarse)',
        media: query,
        onchange: null,
      }) as unknown as MediaQueryList,
  );
}

describe('readJoystick', () => {
  it('reads up as forward and right as right, at full speed on the rim', () => {
    const up = readJoystick(0, -50, 50);
    expect(up.axes.x).toBeCloseTo(0);
    expect(up.axes.y).toBeCloseTo(1);
    const right = readJoystick(50, 0, 50);
    expect(right.axes.x).toBeCloseTo(1);
    expect(right.axes.y).toBeCloseTo(0);
  });

  it('keeps the knob on the rim past the edge and the speed at most 1', () => {
    const far = readJoystick(300, 400, 50);
    expect(Math.hypot(far.knobX, far.knobY)).toBeCloseTo(50);
    expect(Math.hypot(far.axes.x, far.axes.y)).toBeCloseTo(1);
  });

  it('moves nothing inside the deadzone, then ramps from zero', () => {
    const rest = readJoystick(0, -25 * JOYSTICK_DEADZONE, 50);
    expect(rest.axes).toEqual({ x: 0, y: 0 });
    expect(readJoystick(0, 0, 50).axes).toEqual({ x: 0, y: 0 });
    const half = readJoystick(0, -50 * (JOYSTICK_DEADZONE + (1 - JOYSTICK_DEADZONE) / 2), 50);
    expect(half.axes.y).toBeCloseTo(0.5);
  });
});

describe('readJoystick run', () => {
  it('walks inside the rim and runs out at it', () => {
    expect(readJoystick(0, -50, 50).run).toBe(false);
    expect(readJoystick(0, -50 * JOYSTICK_RUN_REACH, 50).run).toBe(true);
    expect(readJoystick(300, 400, 50).run).toBe(true);
    expect(readJoystick(0, 0, 50).run).toBe(false);
  });
});

describe('TouchControls', () => {
  it('shows nothing with a mouse', () => {
    pointer(false);
    const { container } = render(<TouchControls />);
    expect(container.innerHTML).toBe('');
  });

  it('fires interact, inventory, and map from their buttons on a touch screen', () => {
    pointer(true);
    const fired: string[] = [];
    const stops = (['interact', 'inventory', 'map'] as const).map((action) =>
      onAction(action, () => {
        fired.push(action);
      }),
    );
    render(<TouchControls />);
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inventory' }));
    fireEvent.click(screen.getByRole('button', { name: 'Interact' }));
    expect(fired).toEqual(['map', 'inventory', 'interact']);
    for (const stop of stops) stop();
  });

  it('gets out at the wheel from the hand button, as the vehicle key does', () => {
    pointer(true);
    useWorldStore.setState({ mode: 'driving' });
    const fired: string[] = [];
    const stops = (['interact', 'vehicle'] as const).map((action) =>
      onAction(action, () => {
        fired.push(action);
      }),
    );
    render(<TouchControls />);
    fireEvent.click(screen.getByRole('button', { name: 'Get out' }));
    expect(fired).toEqual(['vehicle']);
    for (const stop of stops) stop();
    useWorldStore.setState({ mode: 'onFoot' });
  });

  it('shows a fish button exactly where the fish prompt shows, and it does what T does', () => {
    pointer(true);
    useWorldStore.setState({ mode: 'onFoot', area: 2, focus: 'free' });
    const fired: string[] = [];
    const stop = onAction('ready', () => {
      fired.push('ready');
    });
    useShoreStore.setState({ focus: undefined, labels: {} });
    render(<TouchControls />);
    expect(screen.queryByRole('button', { name: /Fish/ })).toBeNull();
    cleanup();

    useShoreStore.setState({
      focus: { lakeId: 2, atSpot: false },
      labels: { 2: 'Fish here (ready in 36 s)' },
    });
    render(<TouchControls />);
    fireEvent.click(screen.getByRole('button', { name: 'Fish here (ready in 36 s)' }));
    handleKeyDown(new KeyboardEvent('keydown', { code: 'KeyT' }), DEFAULT_BINDINGS);
    expect(fired).toEqual(['ready', 'ready']);
    cleanup();

    // At the wheel the button goes, as the prompt does.
    useWorldStore.setState({ mode: 'driving' });
    render(<TouchControls />);
    expect(screen.queryByRole('button', { name: /Fish/ })).toBeNull();
    useShoreStore.setState({ focus: undefined, labels: {} });
    stop();
  });

  it('steers while a finger holds the pad and lets go when it lifts', () => {
    pointer(true);
    const { container } = render(<TouchControls />);
    const pad = container.querySelector('.dp-stick');
    if (!(pad instanceof HTMLElement)) throw new Error('No joystick.');
    pad.setPointerCapture = () => undefined;
    pad.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    fireEvent.pointerDown(pad, { pointerId: 7, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(pad, { pointerId: 7, clientX: 50, clientY: 0 });
    expect(readMove().y).toBeCloseTo(1);
    // Another finger on the pad does not take it over.
    fireEvent.pointerMove(pad, { pointerId: 8, clientX: 100, clientY: 50 });
    expect(readMove().x).toBeCloseTo(0);
    fireEvent.pointerUp(pad, { pointerId: 7 });
    expect(readMove()).toEqual({ x: 0, y: 0 });
  });

  it('runs while the thumb is out at the rim, and stops when it comes in or lifts', () => {
    pointer(true);
    const { container } = render(<TouchControls />);
    const pad = container.querySelector('.dp-stick');
    if (!(pad instanceof HTMLElement)) throw new Error('No joystick.');
    pad.setPointerCapture = () => undefined;
    pad.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    const knob = pad.querySelector('.dp-stick__knob');
    fireEvent.pointerDown(pad, { pointerId: 3, clientX: 50, clientY: 50 });
    // Halfway out: walking.
    fireEvent.pointerMove(pad, { pointerId: 3, clientX: 50, clientY: 30 });
    expect(isHeld('run')).toBe(false);
    // On the rim of the pad: running, the knob lit.
    fireEvent.pointerMove(pad, { pointerId: 3, clientX: 50, clientY: 0 });
    expect(isHeld('run')).toBe(true);
    expect(knob?.classList.contains('dp-stick__knob--run')).toBe(true);
    fireEvent.pointerMove(pad, { pointerId: 3, clientX: 50, clientY: 30 });
    expect(isHeld('run')).toBe(false);
    fireEvent.pointerMove(pad, { pointerId: 3, clientX: 50, clientY: 0 });
    fireEvent.pointerUp(pad, { pointerId: 3 });
    expect(isHeld('run')).toBe(false);
    expect(knob?.classList.contains('dp-stick__knob--run')).toBe(false);
  });
});
