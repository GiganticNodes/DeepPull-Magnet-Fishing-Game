import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CloudState } from '../../cloud/session.ts';
import { SyncSettingsView } from './SyncSettings.tsx';
import { SYNC_HOW } from './sync-text.ts';

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const LOWER = WALLET.toLowerCase() as Hex;

const SIGNED_OUT: CloudState = {
  phase: 'signedOut',
  wallet: undefined,
  cache: 'locked',
  signature: undefined,
  problem: undefined,
  unlocked: undefined,
  sealed: undefined,
};

function show(state: CloudState) {
  const handlers = { onEnable: vi.fn(), onDisable: vi.fn(), onUnlock: vi.fn() };
  render(<SyncSettingsView state={state} wallet={WALLET} {...handlers} />);
  return handlers;
}

afterEach(() => {
  cleanup();
});

describe('SyncSettingsView', () => {
  it('is hidden when no project is configured', () => {
    const { container } = render(
      <SyncSettingsView
        state={{ ...SIGNED_OUT, phase: 'off' }}
        wallet={WALLET}
        onEnable={vi.fn()}
        onDisable={vi.fn()}
        onUnlock={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('explains the two signatures and turns on only on a click', () => {
    const handlers = show(SIGNED_OUT);
    expect(screen.getByText(SYNC_HOW)).toBeDefined();
    expect(handlers.onEnable).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on sync across devices' }));
    expect(handlers.onEnable).toHaveBeenCalledTimes(1);
  });

  it('shows which of the two signatures the wallet is asked for', () => {
    show({ ...SIGNED_OUT, phase: 'signingIn', signature: 1 });
    expect(screen.getByText('Sign in your wallet (1 of 2)')).toBeDefined();
    cleanup();
    show({ ...SIGNED_OUT, phase: 'signedIn', wallet: LOWER, cache: 'unlocking', signature: 2 });
    expect(screen.getByText('Sign in your wallet (2 of 2)')).toBeDefined();
  });

  it('offers Unlock for a locked cache, and Turn off', () => {
    const handlers = show({ ...SIGNED_OUT, phase: 'signedIn', wallet: LOWER });
    expect(screen.getByText('Locked on this device')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock saved values' }));
    expect(handlers.onUnlock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off sync across devices' }));
    expect(handlers.onDisable).toHaveBeenCalledTimes(1);
  });

  it('shows sync as off for a session of another wallet', () => {
    show({ ...SIGNED_OUT, phase: 'signedIn', wallet: `0x${'b'.repeat(40)}` });
    expect(screen.getByRole('button', { name: 'Turn on sync across devices' })).toBeDefined();
    expect(screen.queryByText('Saved values')).toBeNull();
  });

  it('says what went wrong', () => {
    show({ ...SIGNED_OUT, phase: 'error', problem: 'declined' });
    expect(screen.getByText('The wallet did not sign. Sync stays off.')).toBeDefined();
  });
});
