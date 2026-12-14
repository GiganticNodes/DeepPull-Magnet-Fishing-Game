import { Button, Notice, Row, RowList } from '@deeppull/ui';
import { useId } from 'react';
import { useSignMessage } from 'wagmi';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { cloudSession, useCloudSession } from '../../cloud/cloud-session.ts';
import type { CloudState } from '../../cloud/session.ts';
import './settings-sections.css';
import {
  SYNC_HOW,
  SYNC_TITLE,
  SYNC_WHAT,
  savedValuesStatus,
  syncProblem,
  syncStatus,
} from './sync-text.ts';

export interface SyncSettingsViewProps {
  readonly state: CloudState;
  /** The wallet of the game, lower case or not: sync shows as on only for it. */
  readonly wallet: string;
  readonly onEnable: () => void;
  readonly onDisable: () => void;
  readonly onUnlock: () => void;
}

/**
 * The "Sync across devices" control as it looks for a state. Hidden without a project. Every
 * signature starts from one of its buttons, never on its own.
 */
export function SyncSettingsView({
  state,
  wallet,
  onEnable,
  onDisable,
  onUnlock,
}: SyncSettingsViewProps) {
  const titleId = useId();
  if (state.phase === 'off') return null;
  const mine = state.phase === 'signedIn' && state.wallet === wallet.toLowerCase();
  const view: CloudState =
    state.phase === 'signedIn' && !mine ? { ...state, phase: 'signedOut' } : state;
  const problem = syncProblem(view);
  const signingIn = view.phase === 'signingIn';
  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        Sync
      </h3>
      {problem === undefined ? null : (
        <Notice tone={view.problem === 'cacheDeclined' ? 'warning' : 'error'}>{problem}</Notice>
      )}
      <RowList>
        <Row
          label={SYNC_TITLE}
          meta={SYNC_WHAT}
          value={syncStatus(view)}
          action={
            mine ? (
              <Button tone="quiet" aria-label="Turn off sync across devices" onClick={onDisable}>
                Turn off
              </Button>
            ) : (
              <Button
                busy={signingIn}
                disabled={signingIn}
                aria-label="Turn on sync across devices"
                onClick={onEnable}
              >
                Turn on
              </Button>
            )
          }
        />
        {mine ? (
          <Row
            label="Saved values"
            meta="Sealed with your key, only your wallet opens them"
            value={savedValuesStatus(view)}
            action={
              view.cache === 'unlocked' ? undefined : (
                <Button
                  tone="quiet"
                  busy={view.cache === 'unlocking'}
                  disabled={view.cache === 'unlocking'}
                  aria-label="Unlock saved values"
                  onClick={onUnlock}
                >
                  Unlock
                </Button>
              )
            }
          />
        ) : null}
      </RowList>
      {mine ? null : <p className="dp-settings-section__note">{SYNC_HOW}</p>}
    </section>
  );
}

/**
 * "Sync across devices" for the player of the game board (docs/adr/0024-hybrid-supabase.md).
 * The wallet signs through wagmi: an extension wallet shows its popup, a judge link and the
 * local test wallet sign with their local account without one. The session key never signs.
 */
export function SyncSettings() {
  const state = useCloudSession();
  const { instance } = useGame();
  const { wallet } = usePlay();
  const { mutateAsync: signMessage } = useSignMessage();
  const session = cloudSession();
  const request = {
    wallet,
    chainId: instance.chainId,
    game: instance.game,
    sign: (message: string) => signMessage({ message, account: wallet }),
  };
  return (
    <SyncSettingsView
      state={state}
      wallet={wallet}
      onEnable={() => void session.enable(request)}
      onDisable={() => void session.disable()}
      onUnlock={() => void session.unlock(request)}
    />
  );
}
