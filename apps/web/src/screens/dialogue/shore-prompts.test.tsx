import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { useInteractionStore } from '../../systems/interaction/registry.ts';
import { ActionPrompt } from './ActionPrompt.tsx';
import { FishPrompt, READY_GLOW_MS } from './FishPrompt.tsx';

/**
 * Bug 138: at Village Pond the Angler stands by the jetty. Its talk prompt (E) and the fish
 * prompt (T) show side by side, and where the fish key cannot fish the prompt says why.
 */

const ANGLER = {
  id: 'angler',
  position: { x: 0, z: 0 },
  radius: 3,
  label: 'Talk',
  onInteract: () => undefined,
};

function Prompts() {
  return (
    <div className="dp-prompts">
      <ActionPrompt />
      <FishPrompt />
    </div>
  );
}

beforeEach(() => {
  useWorldStore.setState({ mode: 'onFoot', area: 2, focus: 'free' });
  useShoreStore.setState({
    focus: { lakeId: 1, atSpot: false },
    labels: { 1: 'Fish here (ready in 1 min 43 s)' },
    waiting: {},
  });
});

afterEach(() => {
  cleanup();
  useInteractionStore.getState().setFocused(undefined);
  useShoreStore.setState({ focus: undefined, labels: {}, waiting: {} });
});

describe('the prompts at a lake shore (bug 138)', () => {
  it('shows the talk prompt and the fish prompt together beside the Angler', () => {
    useInteractionStore.getState().setFocused(ANGLER);
    render(<Prompts />);
    expect(screen.getByRole('button', { name: /Talk/ }).textContent).toBe('ETalk');
    expect(screen.getByRole('button', { name: /Fish here/ }).textContent).toBe(
      'TFish here (ready in 1 min 43 s)',
    );
  });

  it('keeps the fish prompt when nothing else is in reach', () => {
    render(<Prompts />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button').textContent).toBe('TFish here (ready in 1 min 43 s)');
  });

  it('says why where no cast can go from, dimmed, with the key still shown', () => {
    useShoreStore.setState({ focus: { lakeId: 3, atSpot: false, hold: { kind: 'wet' } } });
    const { container, unmount } = render(<FishPrompt />);
    expect(container.textContent).toBe('TStep onto the bank');
    expect(container.querySelector('.dp-prompt--waiting')).not.toBeNull();
    unmount();
    useShoreStore.setState({
      focus: { lakeId: 3, atSpot: false, hold: { kind: 'far', meters: 35, side: 'left' } },
    });
    const far = render(<FishPrompt />);
    expect(far.container.textContent).toBe('TWalk 35 m left to fish');
    expect(far.container.querySelector('[aria-disabled="true"]')).not.toBeNull();
  });

  it('dims a lake whose prompt names a gear reason', () => {
    useShoreStore.setState({
      focus: { lakeId: 4, atSpot: false },
      labels: { 4: 'No magnet works here' },
      waiting: { 4: true },
    });
    const { container } = render(<FishPrompt />);
    expect(container.textContent).toBe('TNo magnet works here');
    expect(container.querySelector('.dp-prompt--waiting')).not.toBeNull();
  });
});

describe('the fish prompt when its wait ends (New B)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lights up for a moment so the player sees the key works now, and starts nothing', () => {
    vi.useFakeTimers();
    useShoreStore.setState({
      focus: { lakeId: 1, atSpot: true },
      labels: { 1: 'Fish in 2 s' },
      waiting: { 1: true },
    });
    const { container } = render(<FishPrompt />);
    expect(container.querySelector('.dp-prompt--waiting')).not.toBeNull();
    act(() => {
      useShoreStore.setState({ labels: { 1: 'Fish' }, waiting: { 1: false } });
    });
    expect(container.querySelector('.dp-prompt--ready')).not.toBeNull();
    expect(container.textContent).toBe('TFish');
    act(() => {
      vi.advanceTimersByTime(READY_GLOW_MS);
    });
    expect(container.querySelector('.dp-prompt--ready')).toBeNull();
  });

  it('does not light up for a shore the player only walked up to', () => {
    useShoreStore.setState({ focus: { lakeId: 1, atSpot: true }, labels: { 1: 'Fish' } });
    const { container } = render(<FishPrompt />);
    expect(container.querySelector('.dp-prompt--ready')).toBeNull();
  });
});
