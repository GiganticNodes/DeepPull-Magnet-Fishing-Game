import { Button, Notice } from '@deeppull/ui';
import type { Address } from 'viem';
import { useSignMessage } from 'wagmi';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { cloudSession, useCloudSession } from '../../cloud/cloud-session.ts';
import type { CloudState } from '../../cloud/session.ts';

/** Whether the unlock offer shows: sync is on for this wallet and its saved values are locked. */
export function offersUnlock(state: CloudState, wallet: string): boolean {
  return (
    state.phase === 'signedIn' &&
    state.wallet === wallet.toLowerCase() &&
    state.cache !== 'unlocked'
  );
}

/** The offer itself, without hooks, so screens and tests can show it with any state. */
export function SavedValuesUnlockView({
  unlocking,
  onUnlock,
}: {
  readonly unlocking: boolean;
  readonly onUnlock: () => void;
}) {
  return (
    <Notice tone="info">
      Your catches are saved for this wallet.{' '}
      <Button
        tone="quiet"
        busy={unlocking}
        disabled={unlocking}
        aria-label="Unlock saved values"
        onClick={onUnlock}
      >
        Show them now
      </Button>
    </Notice>
  );
}

/**
 * Offers the one signature that opens the saved values of "Sync across devices" (ADR 0024) where
 * the player waits for them: after a reload the key is gone from memory, and the game never asks
 * for a signature on its own. Shows nothing when sync is off, for another wallet, or unlocked.
 */
export function SavedValuesUnlock() {
  const state = useCloudSession();
  const { wallet } = usePlay();
  // The wallet hooks live below the check: with sync off nothing here needs wagmi.
  return offersUnlock(state, wallet) ? <UnlockOffer state={state} wallet={wallet} /> : null;
}

function UnlockOffer({ state, wallet }: { readonly state: CloudState; readonly wallet: Address }) {
  const { instance } = useGame();
  const { mutateAsync: signMessage } = useSignMessage();
  return (
    <SavedValuesUnlockView
      unlocking={state.cache === 'unlocking'}
      onUnlock={() =>
        void cloudSession().unlock({
          wallet,
          chainId: instance.chainId,
          game: instance.game,
          sign: (message: string) => signMessage({ message, account: wallet }),
        })
      }
    />
  );
}
