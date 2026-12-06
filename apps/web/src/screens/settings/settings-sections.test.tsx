import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_BINDINGS,
  DEFAULT_MASTER,
  DEFAULT_VOLUME,
  useSettingsStore,
} from '../../state/settings-store.ts';
import { useCreditsStore } from '../credits/CreditsScreen.tsx';
import { AboutSettings } from './AboutSettings.tsx';
import { AudioSettings } from './AudioSettings.tsx';
import { ControlSettings } from './ControlSettings.tsx';
import { GraphicsSettings } from './GraphicsSettings.tsx';

afterEach(() => {
  cleanup();
  const settings = useSettingsStore.getState();
  settings.resetBindings();
  settings.setMaster(DEFAULT_MASTER);
  for (const [channel, value] of Object.entries(DEFAULT_VOLUME)) {
    settings.setVolume(channel as keyof typeof DEFAULT_VOLUME, value);
  }
  settings.setQuality('medium');
  settings.setReducedMotion('system');
  settings.setMaxFps('60');
});

/** The row of an action in the controls list. */
function rowOf(label: string): HTMLElement {
  const row = screen.getByText(label, { selector: '.dp-line__label' }).closest('li');
  if (row === null) throw new Error(`No row ${label}.`);
  return row;
}

describe('ControlSettings', () => {
  it('binds the next key pressed to the action, and keeps the second key', () => {
    render(<ControlSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the key for Forward' }));
    expect(within(rowOf('Forward')).getByText('Press a key')).toBeDefined();
    fireEvent.keyDown(document.body, { code: 'KeyI', key: 'i' });
    expect(useSettingsStore.getState().bindings.forward).toEqual(['KeyI', 'ArrowUp']);
    expect(within(rowOf('Forward')).getByText('I, Up')).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('Forward: I');
  });

  it('takes a key from the action that had it, which then shows None', () => {
    render(<ControlSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the key for Map' }));
    fireEvent.keyDown(document.body, { code: 'KeyE', key: 'e' });
    expect(useSettingsStore.getState().bindings.map).toEqual(['KeyE']);
    expect(useSettingsStore.getState().bindings.interact).toEqual([]);
    expect(within(rowOf('Interact')).getByText('None')).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('Map: E, taken from Interact');
  });

  it('cancels on Escape without the key reaching the game or the sheet', () => {
    const sheet = vi.fn();
    document.addEventListener('keydown', sheet);
    render(<ControlSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the key for Map' }));
    fireEvent.keyDown(document.body, { code: 'Escape', key: 'Escape' });
    expect(sheet).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().bindings.map).toEqual(DEFAULT_BINDINGS.map);
    expect(screen.getByRole('button', { name: 'Change the key for Map' })).toBeDefined();
    // Not waiting any more: the next key is the game's again.
    fireEvent.keyDown(document.body, { code: 'KeyQ', key: 'q' });
    expect(sheet).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', sheet);
  });

  it('waits past a modifier and resets every key to the defaults', () => {
    render(<ControlSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the key for Journal' }));
    fireEvent.keyDown(document.body, { code: 'ShiftLeft', key: 'Shift' });
    expect(within(rowOf('Journal')).getByText('Press a key')).toBeDefined();
    fireEvent.keyDown(document.body, { code: 'KeyK', key: 'k' });
    expect(useSettingsStore.getState().bindings.journal).toEqual(['KeyK']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset keys' }));
    expect(useSettingsStore.getState().bindings).toEqual(DEFAULT_BINDINGS);
  });
});

describe('AudioSettings', () => {
  it('sets each channel from its slider and shows Off at zero', () => {
    render(<AudioSettings />);
    const music = screen.getByRole('slider', { name: 'Music volume' });
    fireEvent.change(music, { target: { value: '35' } });
    expect(useSettingsStore.getState().volume.music).toBeCloseTo(0.35);
    fireEvent.change(screen.getByRole('slider', { name: 'Effects volume' }), {
      target: { value: '0' },
    });
    expect(useSettingsStore.getState().volume.sfx).toBe(0);
    expect(within(rowOf('Effects')).getByText('Off')).toBeDefined();
    fireEvent.change(screen.getByRole('slider', { name: 'Voices volume' }), {
      target: { value: '60' },
    });
    expect(useSettingsStore.getState().volume.voice).toBeCloseTo(0.6);
    expect(screen.getAllByRole('slider')).toHaveLength(5);
  });

  it('sets the master volume over every channel', () => {
    render(<AudioSettings />);
    const master = screen.getByRole('slider', { name: 'Master volume' });
    expect(master.getAttribute('value')).toBe(String(Math.round(DEFAULT_MASTER * 100)));
    fireEvent.change(master, { target: { value: '45' } });
    expect(useSettingsStore.getState().master).toBeCloseTo(0.45);
    expect(useSettingsStore.getState().volume).toEqual(DEFAULT_VOLUME);
  });

  it('turns the subtitles of spoken lines off and on', () => {
    render(<AudioSettings />);
    const subtitles = screen.getByRole('group', { name: 'Subtitles' });
    fireEvent.click(within(subtitles).getByRole('button', { name: 'Off' }));
    expect(useSettingsStore.getState().subtitles).toBe(false);
    expect(
      within(subtitles).getByRole('button', { name: 'Off' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(subtitles).getByRole('button', { name: 'On' }));
    expect(useSettingsStore.getState().subtitles).toBe(true);
  });
});

describe('GraphicsSettings', () => {
  it('chooses the quality preset and the motion setting', () => {
    render(<GraphicsSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'High' }));
    expect(useSettingsStore.getState().quality).toBe('high');
    expect(screen.getByRole('button', { name: 'High' }).getAttribute('aria-pressed')).toBe('true');
    const motion = screen.getByRole('group', { name: 'Reduced motion' });
    fireEvent.click(within(motion).getByRole('button', { name: 'On' }));
    expect(useSettingsStore.getState().reducedMotion).toBe('on');
  });

  it('caps the frame rate at 60 until the player chooses another cap', () => {
    render(<GraphicsSettings />);
    const cap = screen.getByRole('group', { name: 'Max FPS' });
    expect(within(cap).getByRole('button', { name: '60' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(within(cap).getByRole('button', { name: 'Unlimited' }));
    expect(useSettingsStore.getState().maxFps).toBe('unlimited');
    fireEvent.click(within(cap).getByRole('button', { name: '30' }));
    expect(useSettingsStore.getState().maxFps).toBe('30');
  });
});

describe('AboutSettings', () => {
  it('closes the settings and opens the credits', () => {
    useCreditsStore.getState().setOpen(false);
    const onLeave = vi.fn();
    render(<AboutSettings onLeave={onLeave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the credits' }));
    expect(onLeave).toHaveBeenCalledOnce();
    expect(useCreditsStore.getState().open).toBe(true);
    useCreditsStore.getState().setOpen(false);
  });
});
