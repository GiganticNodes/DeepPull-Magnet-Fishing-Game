import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Wagmi from 'wagmi';

import { PermitGate } from './PermitGate.tsx';

/**
 * The permit step before the game: the player can go back to the title screen with "Use another
 * wallet", even while the wallet asks for the signature (a permit sends nothing), and a judge
 * link offers no other wallet.
 */

const fakes = vi.hoisted(() => ({
  judge: false,
  signing: false,
  disconnect: vi.fn(),
  grant: vi.fn(),
}));

vi.mock('wagmi', async (importOriginal) => ({
  ...(await importOriginal<typeof Wagmi>()),
  useDisconnect: () => ({ mutate: fakes.disconnect, isPending: false }),
  useConnectors: () => (fakes.judge ? [{ type: 'deepPullJudge' }] : [{ type: 'injected' }]),
}));
vi.mock('@zama-fhe/react-sdk', () => ({
  useHasPermit: () => ({ data: false, isLoading: false }),
  useGrantPermit: () => ({ mutate: fakes.grant, isPending: fakes.signing, isError: false }),
}));
vi.mock('../../app/GameContext.tsx', () => ({
  useGame: () => ({ instance: { game: '0x8A791620dd6260079BF849Dc5567aDC3F2FdC318' } }),
}));

function renderGate() {
  render(
    <PermitGate>
      <p>The game</p>
    </PermitGate>,
  );
}

beforeEach(() => {
  fakes.judge = false;
  fakes.signing = false;
  fakes.disconnect.mockReset();
  fakes.grant.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('PermitGate', () => {
  it('offers "Use another wallet" beside the permit, and it disconnects', () => {
    renderGate();
    expect(screen.getByRole('button', { name: 'Sign the permit' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use another wallet' }));
    expect(fakes.disconnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('The game')).toBeNull();
  });

  it('keeps the way out while the wallet asks for the signature', () => {
    fakes.signing = true;
    renderGate();
    const exit = screen.getByRole<HTMLButtonElement>('button', { name: 'Use another wallet' });
    expect(exit.disabled).toBe(false);
  });

  it('shows no other wallet on a judge link', () => {
    fakes.judge = true;
    renderGate();
    expect(screen.queryByRole('button', { name: 'Use another wallet' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign the permit' })).toBeTruthy();
  });
});
