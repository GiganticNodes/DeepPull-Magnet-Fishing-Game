import { CONTAINERS, contentByCode, contentCode, type Container } from '@deeppull/game-data';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionState } from '../../chain/transaction-machine.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { resetOpeningClaims } from '../../systems/audio/opening-claims.ts';
import { REVEAL_TIMING } from '../../systems/container-reveal/reveal-timeline.ts';
import { resetOpeningVeils } from '../../systems/container-reveal/reveal-veil.ts';
import { ContainerOpening } from './ContainerOpening.tsx';

/** The sheet's line of an opening keeps the content to itself until the reveal bursts open. */

function containerOf(code: number): Container {
  const container = CONTAINERS.find((candidate) => candidate.code === code);
  if (container === undefined) throw new RangeError(`No container ${code}.`);
  return container;
}

const TIN = containerOf(49);
const CROWN = contentByCode(contentCode(5, 0));
const DONE: TransactionState = {
  phase: 'done',
  action: 'open',
  hash: undefined,
  failure: undefined,
};
const PENDING: TransactionState = { ...DONE, phase: 'pending' };

function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    act(() => {
      vi.advanceTimersByTime(Math.min(50, left));
    });
  }
}

/** The opening's line in the sheet, outside the reveal over the screen. */
function sheetLine(container: HTMLElement): string {
  return container.textContent;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  useSettingsStore.setState({ reducedMotion: 'off' });
});

afterEach(() => {
  cleanup();
  resetOpeningClaims();
  resetOpeningVeils();
  useSettingsStore.setState({ reducedMotion: 'system' });
  vi.useRealTimers();
});

describe('ContainerOpening', () => {
  it('shows the catch tag in the sheet only once the reveal has burst open', () => {
    const view = render(
      <ContainerOpening recordId={4n} container={TIN} state={PENDING} content={undefined} />,
    );
    advance(500);
    // The content is decrypted while the box still shakes.
    view.rerender(<ContainerOpening recordId={4n} container={TIN} state={DONE} content={CROWN} />);
    expect(sheetLine(view.container)).toContain('Opening the Tin Coin Box');
    expect(document.body.textContent).not.toContain(CROWN.name);

    advance(REVEAL_TIMING.minAnticipation + REVEAL_TIMING.charge);
    expect(sheetLine(view.container)).toContain(CROWN.name);
    expect(view.container.querySelector('.dp-tag-slot')).not.toBeNull();
  });
});
