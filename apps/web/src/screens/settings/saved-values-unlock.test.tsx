import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CloudState } from '../../cloud/session.ts';
import { offersUnlock, SavedValuesUnlockView } from './SavedValuesUnlock.tsx';

afterEach(cleanup);

const WALLET = '0xAbCdEf0000000000000000000000000000000001';

function state(overrides: Partial<CloudState>): CloudState {
  return {
    phase: 'signedIn',
    wallet: WALLET.toLowerCase() as `0x${string}`,
    cache: 'locked',
    signature: undefined,
    problem: undefined,
    unlocked: undefined,
    sealed: undefined,
    ...overrides,
  };
}

describe('offersUnlock', () => {
  it('offers the unlock when sync is on for this wallet and the values are locked', () => {
    expect(offersUnlock(state({}), WALLET)).toBe(true);
    expect(offersUnlock(state({ cache: 'unlocking' }), WALLET)).toBe(true);
  });

  it('stays hidden when sync is off, for another wallet, or once unlocked', () => {
    expect(offersUnlock(state({ phase: 'off' }), WALLET)).toBe(false);
    expect(offersUnlock(state({ phase: 'signedOut' }), WALLET)).toBe(false);
    expect(offersUnlock(state({ cache: 'unlocked' }), WALLET)).toBe(false);
    expect(
      offersUnlock(state({ wallet: '0x0000000000000000000000000000000000000002' }), WALLET),
    ).toBe(false);
  });
});

describe('SavedValuesUnlockView', () => {
  it('asks for the signature only when the player presses the button', () => {
    const onUnlock = vi.fn();
    render(<SavedValuesUnlockView unlocking={false} onUnlock={onUnlock} />);
    expect(onUnlock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock saved values' }));
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('cannot be pressed again while the wallet is asked', () => {
    render(<SavedValuesUnlockView unlocking onUnlock={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Unlock saved values' })).toHaveProperty(
      'disabled',
      true,
    );
  });
});
