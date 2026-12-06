import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useInputDeviceStore } from '../../state/input-device-store.ts';
import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { onAction } from '../../systems/input/input.ts';
import { FishPrompt } from './FishPrompt.tsx';
import { promptKey } from './prompt-key.ts';

/** Bug 90: the fish prompt shows the key or the pad button of the device in use. */

beforeEach(() => {
  useWorldStore.setState({ mode: 'onFoot', area: 2, focus: 'free' });
  useShoreStore.setState({ focus: { lakeId: 2, atSpot: false }, labels: {} });
});

afterEach(() => {
  cleanup();
  useShoreStore.setState({ focus: undefined, labels: {} });
  useInputDeviceStore.setState({ device: 'keyboard' });
});

describe('promptKey', () => {
  it('shows the bound key at the keyboard, the pad button with a pad, and nothing on touch', () => {
    expect(promptKey('ready', 'keyboard', DEFAULT_BINDINGS.ready)).toEqual({
      label: 'T',
      pad: false,
    });
    expect(promptKey('ready', 'gamepad', DEFAULT_BINDINGS.ready)).toEqual({
      label: 'LB',
      pad: true,
    });
    expect(promptKey('interact', 'gamepad', DEFAULT_BINDINGS.interact)).toEqual({
      label: 'A',
      pad: true,
    });
    expect(promptKey('ready', 'touch', DEFAULT_BINDINGS.ready)).toBeUndefined();
    // A remapped key shows; an action left without a key shows no cap at the keyboard.
    expect(promptKey('ready', 'keyboard', ['KeyG'])?.label).toBe('G');
    expect(promptKey('ready', 'keyboard', [])).toBeUndefined();
  });
});

describe('FishPrompt', () => {
  it('shows T at the keyboard and LB after a pad press, and a tap fishes as both do', () => {
    const fired: string[] = [];
    const stop = onAction('ready', () => {
      fired.push('ready');
    });
    const { container } = render(<FishPrompt />);
    expect(container.querySelector('kbd')?.textContent).toBe('T');
    expect(container.querySelector('.dp-prompt__key--pad')).toBeNull();

    useInputDeviceStore.setState({ device: 'gamepad' });
    const { container: padView } = render(<FishPrompt />);
    expect(padView.querySelector('kbd.dp-prompt__key--pad')?.textContent).toBe('LB');

    const [button] = screen.getAllByRole('button', { name: /Fish/ });
    if (button === undefined) throw new Error('No fish prompt.');
    fireEvent.click(button);
    expect(fired).toEqual(['ready']);
    stop();
  });

  it('hides away from a shore, at the wheel, and while fishing', () => {
    useShoreStore.setState({ focus: undefined });
    expect(render(<FishPrompt />).container.innerHTML).toBe('');
    cleanup();
    useShoreStore.setState({ focus: { lakeId: 2, atSpot: false } });
    useWorldStore.setState({ mode: 'driving' });
    expect(render(<FishPrompt />).container.innerHTML).toBe('');
    cleanup();
    useWorldStore.setState({ mode: 'onFoot', focus: 'fishing' });
    expect(render(<FishPrompt />).container.innerHTML).toBe('');
  });
});
