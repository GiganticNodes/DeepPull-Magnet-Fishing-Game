import { DIALOGUE } from '@deeppull/game-data';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_VOLUME, useSettingsStore } from '../../state/settings-store.ts';
import { AFTER_VOICE_MS, useSpokenLine } from '../../systems/audio/voice.ts';
import { readingMs, useSubtitleStore } from '../../systems/interaction/subtitles.ts';
import { Subtitles } from './Subtitles.tsx';

/** Agent 101: spoken lines stay in step with their subtitle, which the settings may hide. */

const GREETING = DIALOGUE.merchant.greeting;

function say(text: string, hold = false): number {
  act(() => {
    useSubtitleStore.getState().say([{ speaker: 'merchant', text, hold }], 'now');
  });
  return useSubtitleStore.getState().queue[0]?.key ?? -1;
}

const subtitle = (): HTMLElement | null => document.querySelector('.dp-subtitle');

beforeEach(() => {
  vi.useFakeTimers();
  useSubtitleStore.getState().clear();
  useSpokenLine.setState({ key: undefined, seconds: undefined });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useSettingsStore.getState().setSubtitles(true);
  useSettingsStore.getState().setVolume('voice', DEFAULT_VOLUME.voice);
});

describe('Subtitles', () => {
  it('stay on screen until the recording of a spoken line ends', () => {
    render(<Subtitles />);
    const key = say(GREETING);
    expect(subtitle()?.dataset.voiced).toBe('true');
    const recording = readingMs(GREETING) / 1_000 + 2;
    act(() => {
      useSpokenLine.setState({ key, seconds: recording });
    });
    act(() => {
      vi.advanceTimersByTime(readingMs(GREETING) + 100);
    });
    expect(screen.getByText(GREETING)).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(2_000 + AFTER_VOICE_MS);
    });
    expect(screen.queryByText(GREETING)).toBeNull();
  });

  it('hide spoken small talk with subtitles off, but never a silent or held line', () => {
    useSettingsStore.getState().setSubtitles(false);
    render(<Subtitles />);
    say(GREETING);
    expect(subtitle()?.classList.contains('dp-subtitle--spoken-only')).toBe(true);
    // Still in the live region for screen readers.
    expect(screen.getByText(GREETING)).toBeDefined();
    say('A line nobody recorded.');
    expect(subtitle()?.classList.contains('dp-subtitle--spoken-only')).toBe(false);
    say(GREETING, true);
    expect(subtitle()?.classList.contains('dp-subtitle--spoken-only')).toBe(false);
  });

  it('show every line while the voice is muted', () => {
    useSettingsStore.getState().setSubtitles(false);
    useSettingsStore.getState().setVolume('voice', 0);
    render(<Subtitles />);
    say(GREETING);
    expect(subtitle()?.dataset.voiced).toBe('false');
    expect(subtitle()?.classList.contains('dp-subtitle--spoken-only')).toBe(false);
  });
});
