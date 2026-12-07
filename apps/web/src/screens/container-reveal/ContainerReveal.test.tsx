import { CONTAINERS, contentByCode, contentCode, type Container } from '@deeppull/game-data';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionState } from '../../chain/transaction-machine.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { resetOpeningClaims, takeOpeningClaim } from '../../systems/audio/opening-claims.ts';
import { onSoundRequest } from '../../systems/audio/sound-bus.ts';
import { REVEAL_TIMING } from '../../systems/container-reveal/reveal-timeline.ts';
import { resetOpeningVeils, veiledRecords } from '../../systems/container-reveal/reveal-veil.ts';
import { isInputHeld } from '../../systems/input/input.ts';
import { ContainerReveal } from './ContainerReveal.tsx';

/**
 * The container reveal over the screen: an anticipation that tells nothing until the content is
 * decrypted, the burst and the card in the tier's light, the skip and close keys, and the
 * failure path.
 */

/** A container of the catalog by its code. */
function containerOf(code: number): Container {
  const container = CONTAINERS.find((candidate) => candidate.code === code);
  if (container === undefined) throw new RangeError(`No container ${code}.`);
  return container;
}

const TIN = containerOf(49);
const RECORD = 7n;
const CROWN = contentByCode(contentCode(5, 0));

function tx(phase: TransactionState['phase']): TransactionState {
  return {
    phase,
    action: 'open',
    hash: undefined,
    failure:
      phase === 'failed'
        ? { code: 'Network', message: 'The node did not answer.', hint: 'Try again.' }
        : undefined,
  };
}

/** Moves the clock in small steps, so each stage change schedules the next one. */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    act(() => {
      vi.advanceTimersByTime(Math.min(50, left));
    });
  }
}

function press(code: string) {
  act(() => {
    fireEvent.keyDown(window, { code, key: code === 'Space' ? ' ' : code });
  });
}

const reveal = () => document.body.querySelector<HTMLElement>('.dp-reveal');

let sounds: string[] = [];
let stopSounds: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  useSettingsStore.setState({ reducedMotion: 'off' });
  sounds = [];
  stopSounds = onSoundRequest((id) => {
    sounds.push(id);
  });
});

afterEach(() => {
  cleanup();
  stopSounds();
  resetOpeningClaims();
  resetOpeningVeils();
  useSettingsStore.setState({ reducedMotion: 'system' });
  vi.useRealTimers();
});

describe('ContainerReveal', () => {
  it('builds up suspense without a hint for as long as the chain takes, then bursts in the tier light', () => {
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('preparing')}
        content={undefined}
      />,
    );
    expect(reveal()?.getAttribute('role')).toBe('dialog');
    expect(reveal()?.textContent).toContain('Opening the Tin Coin Box');
    expect(isInputHeld()).toBe(true);

    const stages = new Set<string>();
    for (let ms = 0; ms < 20_000; ms += 50) {
      advance(50);
      stages.add(reveal()?.className.replace(/^.*dp-reveal--/, '') ?? '');
      expect(reveal()?.dataset.tier).toBeUndefined();
      expect(reveal()?.textContent).not.toContain(CROWN.name);
    }
    expect([...stages].sort()).toEqual(['enter', 'idle', 'shake', 'wobble']);
    expect(sounds.filter((id) => id === 'container-rattle').length).toBeGreaterThan(5);
    expect(sounds.some((id) => id.startsWith('jingle-'))).toBe(false);

    view.rerender(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('decrypting')}
        content={undefined}
      />,
    );
    view.rerender(
      <ContainerReveal recordId={RECORD} container={TIN} state={tx('done')} content={CROWN} />,
    );
    expect(reveal()?.className).toContain('dp-reveal--charge');
    expect(reveal()?.dataset.tier).toBeUndefined();

    advance(REVEAL_TIMING.charge);
    expect(reveal()?.className).toContain('dp-reveal--burst');
    expect(reveal()?.dataset.tier).toBe('legendary');
    expect(sounds.slice(-2)).toEqual(['hinge-creak', 'jingle-legendary']);
    // The record book that catches up later stays quiet: the reveal played the opening.
    expect(takeOpeningClaim()).toBe(true);

    advance(REVEAL_TIMING.burst + REVEAL_TIMING.rise);
    expect(reveal()?.className).toContain('dp-reveal--encore');
    advance(REVEAL_TIMING.encore);
    expect(reveal()?.className).toContain('dp-reveal--card');
    const card = reveal()?.querySelector('.dp-tag');
    expect(card?.textContent).toContain('Royal Crown');
    expect(card?.textContent).toContain('5,500');
    expect(card?.textContent).toContain('Legendary');
    // A content has no weight of its own: the box's weight stays on its row in the hold.
    expect(card?.textContent).not.toContain('kg');
    expect(sounds).toContain('badge-unlocked');
    expect(sounds.at(-1)).toBe('sell');
  });

  it('skips to the reveal only once the content is known, and closes the card on Escape', () => {
    const sheetEscape = vi.fn();
    document.addEventListener('keydown', sheetEscape);
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('pending')}
        content={undefined}
      />,
    );
    advance(3_000);
    press('Space');
    press('Enter');
    expect(reveal()?.className).toMatch(/dp-reveal--(shake|wobble)/);

    view.rerender(
      <ContainerReveal recordId={RECORD} container={TIN} state={tx('done')} content={CROWN} />,
    );
    press('Space');
    expect(reveal()?.className).toContain('dp-reveal--burst');
    act(() => {
      reveal()?.click();
    });
    expect(reveal()?.className).toContain('dp-reveal--card');
    advance(REVEAL_TIMING.cardGuard);
    press('Escape');
    expect(reveal()?.className).toContain('dp-reveal--leave');
    advance(REVEAL_TIMING.leave);
    expect(reveal()).toBeNull();
    expect(isInputHeld()).toBe(false);
    // The sheet behind never saw the keys, so Escape did not close it.
    expect(sheetEscape).not.toHaveBeenCalled();
    document.removeEventListener('keydown', sheetEscape);
  });

  it('settles the box and shows the error line when the opening fails', () => {
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('pending')}
        content={undefined}
      />,
    );
    advance(2_500);
    view.rerender(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('failed')}
        content={undefined}
      />,
    );
    expect(reveal()?.className).toContain('dp-reveal--settle');
    advance(REVEAL_TIMING.settle);
    expect(reveal()?.className).toContain('dp-reveal--failed');
    expect(reveal()?.textContent).toContain('The node did not answer. Try again.');
    expect(reveal()?.querySelector('.dp-reveal__item')).toBeNull();
    expect(sounds.some((id) => id === 'hinge-creak' || id.startsWith('jingle-'))).toBe(false);
    // Nothing was played: the director keeps the sound of any later opening.
    advance(REVEAL_TIMING.failedHold + REVEAL_TIMING.leave);
    expect(reveal()).toBeNull();
    expect(takeOpeningClaim()).toBe(false);
  });

  it('does not take the failure of an earlier opening for its own', () => {
    render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('failed')}
        content={undefined}
      />,
    );
    advance(1_000);
    expect(reveal()?.className).toContain('dp-reveal--idle');
  });

  it('veils the content elsewhere until the burst, and lifts the veil when it closes early', () => {
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('pending')}
        content={undefined}
      />,
    );
    expect(veiledRecords().has(RECORD)).toBe(true);
    advance(1_000);
    view.rerender(
      <ContainerReveal recordId={RECORD} container={TIN} state={tx('done')} content={CROWN} />,
    );
    // Known, but still in the anticipation and the charge: the rows and the HUD wait.
    expect(veiledRecords().has(RECORD)).toBe(true);
    advance(REVEAL_TIMING.minAnticipation - 1_000);
    expect(reveal()?.className).toContain('dp-reveal--charge');
    expect(veiledRecords().has(RECORD)).toBe(true);
    advance(REVEAL_TIMING.charge);
    expect(reveal()?.className).toContain('dp-reveal--burst');
    expect(veiledRecords().size).toBe(0);
    view.unmount();

    // A sheet closed under the anticipation takes the reveal with it, and the veil and the hold.
    const early = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('pending')}
        content={undefined}
      />,
    );
    expect(veiledRecords().has(RECORD)).toBe(true);
    expect(isInputHeld()).toBe(true);
    early.unmount();
    expect(veiledRecords().size).toBe(0);
    expect(isInputHeld()).toBe(false);
  });

  it('takes a failure that came with its start for its own', () => {
    // The state the reveal found is an earlier opening's failure; this opening's start and its
    // failure reach the screen in one render, so no busy state is ever seen.
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('failed')}
        content={undefined}
      />,
    );
    view.rerender(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('failed')}
        content={undefined}
      />,
    );
    expect(reveal()?.className).toContain('dp-reveal--settle');
    expect(veiledRecords().size).toBe(0);
    advance(REVEAL_TIMING.settle + REVEAL_TIMING.failedHold + REVEAL_TIMING.leave);
    expect(reveal()).toBeNull();
    expect(isInputHeld()).toBe(false);
  });

  it('fades to the card without shaking when the player asked for less motion', () => {
    useSettingsStore.setState({ reducedMotion: 'on' });
    const view = render(
      <ContainerReveal
        recordId={RECORD}
        container={TIN}
        state={tx('pending')}
        content={undefined}
      />,
    );
    advance(10_000);
    expect(reveal()?.className).toContain('dp-reveal--idle');
    expect(reveal()?.className).toContain('dp-reveal--reduced');
    expect(sounds).not.toContain('container-rattle');
    view.rerender(
      <ContainerReveal recordId={RECORD} container={TIN} state={tx('done')} content={CROWN} />,
    );
    expect(reveal()?.className).toContain('dp-reveal--card');
    expect(reveal()?.querySelector('.dp-reveal__rays')).toBeNull();
    expect(reveal()?.querySelector('.dp-reveal__piece')).toBeNull();
    expect(sounds).toEqual(['hinge-creak', 'jingle-legendary', 'sell']);
  });
});
