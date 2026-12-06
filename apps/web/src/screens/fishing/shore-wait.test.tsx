import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { NUDGE_MS, useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { spotLabel, spotOffer, spotWaits } from '../../systems/fishing/trip-here.ts';
import { FishPrompt } from '../dialogue/FishPrompt.tsx';
import { FishingHud } from './FishingHud.tsx';

/**
 * Bug 132: a trip started at a lake's shore waits for the chain's minimum travel time
 * (`travel` sets `arrivalTime`, `cast` reverts `NotArrived` before it). The wait shows once, on
 * the fish prompt itself, dimmed with a countdown from the chain's arrival time; no banner stands
 * over the world, and a press too early only nudges the prompt.
 */

const chain = vi.hoisted(() => ({ now: 1_030 }));
vi.mock('../../chain/use-chain-now.ts', () => ({ useChainNow: () => chain.now }));

const TRAVELER = { location: 2, vehicleClass: 1, magnetLevel: [1, 0, 0, 0], fuel: [100, 0, 0, 0] };
const ARRIVAL = 1_060;

/** What the fishing director writes into the shore store each second, for Forest Lake. */
function labelForestLake(now: number): void {
  const offer = spotOffer(2, { traveler: TRAVELER, arrivalTime: ARRIVAL, now, ended: false });
  useShoreStore
    .getState()
    .setLabel(2, spotLabel(offer, { vehicle: 'Car', now }), spotWaits(offer, false));
}

beforeEach(() => {
  chain.now = 1_030;
  useWorldStore.setState({
    mode: 'onFoot',
    area: 0,
    focus: 'free',
    hereTrip: { to: 2, arrivalTime: ARRIVAL },
  });
  useShoreStore.setState({
    focus: { lakeId: 2, atSpot: false },
    labels: {},
    waiting: {},
    nudgedAt: undefined,
  });
  useFishingStore.setState({ notice: undefined, lakeId: undefined });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useWorldStore.setState({ hereTrip: undefined });
  useShoreStore.setState({ focus: undefined, labels: {}, waiting: {}, nudgedAt: undefined });
});

describe('the wait of a trip started at the shore', () => {
  it('shows one countdown, on the prompt, and no banner', () => {
    labelForestLake(chain.now);
    const hud = render(<FishingHud />);
    const prompt = render(<FishPrompt />);
    // The HUD raises nothing for the lake's wait: no "setting up" line, no status banner text.
    expect(hud.container.textContent).toBe('');
    expect(screen.queryByText(/Setting up/)).toBeNull();
    // Exactly one countdown on the page, on the dimmed prompt.
    expect(screen.getAllByText(/^Fish in /)).toHaveLength(1);
    const button = prompt.container.querySelector('button');
    expect(button?.textContent).toBe('TFish in 30 s');
    expect(button?.classList.contains('dp-prompt--waiting')).toBe(true);
    expect(button?.getAttribute('aria-disabled')).toBe('true');
  });

  it('ticks down with the chain time and is gone at the arrival', () => {
    labelForestLake(chain.now);
    const view = render(<FishPrompt />);
    for (const [now, text] of [
      [1_031, 'Fish in 29 s'],
      [1_045, 'Fish in 15 s'],
      [1_059, 'Fish in 1 s'],
    ] as const) {
      act(() => {
        labelForestLake(now);
      });
      expect(view.container.querySelector('.dp-prompt__label')?.textContent).toBe(text);
    }
    act(() => {
      labelForestLake(ARRIVAL);
    });
    const button = view.container.querySelector('button');
    expect(button?.textContent).toBe('TFish');
    expect(button?.classList.contains('dp-prompt--waiting')).toBe(false);
    expect(button?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('nudges the prompt on a press too early, and the nudge ends by itself', () => {
    vi.useFakeTimers();
    labelForestLake(chain.now);
    const view = render(<FishPrompt />);
    act(() => {
      useShoreStore.getState().nudge(5_000);
    });
    expect(view.container.querySelector('.dp-prompt--nudged')).not.toBeNull();
    // Still one prompt, still no notice line.
    expect(view.container.querySelectorAll('button')).toHaveLength(1);
    expect(useFishingStore.getState().notice).toBeUndefined();
    act(() => {
      vi.advanceTimersByTime(NUDGE_MS + 10);
    });
    expect(view.container.querySelector('.dp-prompt--nudged')).toBeNull();
    expect(useShoreStore.getState().nudgedAt).toBeUndefined();
  });

  it('keeps the one line of a trip to Town started at a counter', () => {
    useWorldStore.setState({ hereTrip: { to: 0, arrivalTime: ARRIVAL } });
    render(<FishingHud />);
    expect(screen.getAllByRole('status').map((line) => line.textContent)).toContain(
      'Arriving in Town: 30 s',
    );
    expect(screen.getAllByText(/Arriving in Town/)).toHaveLength(1);
  });
});
