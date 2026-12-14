import { Button, Notice, Row, RowList, Sheet, Spinner, WalletIcon } from '@deeppull/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { zeroAddress } from 'viem';
import { useConnectors, useDisconnect, useWriteContract } from 'wagmi';

import { useGame } from '../../app/GameContext.tsx';
import { isJudgeConnector } from '../../app/judge-connector.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { forgetSessionAccount } from '../../chain/session-account.ts';
import {
  NOTHING_TO_RETURN,
  PLAIN_TRANSFER_GAS,
  describeReturnFailure,
  planGasReturn,
  returnUnusedGas,
} from '../../chain/session-funds.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { formatEth } from '../../lib/eth.ts';
import { formatDuration, shortAddress } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { isAnyRunning, useActivityStore } from '../../state/activity-store.ts';
import { PLENTY_OF_MOVES } from '../../systems/session-gas.ts';
import { seasonLabel } from '../connect/season-text.ts';
import { TopUpButton, useSessionGas, useTopUp } from '../hud/SessionGas.tsx';
import type { SheetPanelProps } from '../panels.ts';
import { AboutSettings } from './AboutSettings.tsx';
import { AudioSettings } from './AudioSettings.tsx';
import { ControlSettings } from './ControlSettings.tsx';
import { GraphicsSettings } from './GraphicsSettings.tsx';
import { confirmationText, type SessionEnding } from './settings-text.ts';
import { SyncSettings } from './SyncSettings.tsx';

const RETURN_ACTION = 'returnGas';
const END_ACTION = 'endSession';

/** Casts the gas money pays for, as a value: `12`, `99+`. */
function castsLeft(moves: number): string {
  return moves > PLENTY_OF_MOVES ? `${PLENTY_OF_MOVES}+` : moves.toString();
}

/**
 * The settings (PRD 13.4 and 14): the wallet with Disconnect, the session key with its expiry
 * and its gas money, a top up when it runs low, "Return unused gas", ending the session from
 * the wallet, and forgetting the key in this browser; then the season and its network, and the
 * opt-in "Sync across devices" when a project is configured. Only "End this session", the top
 * up, and turning on sync open the wallet: the return is signed by the session key.
 * A key is never forgotten while it still holds gas money worth sending back.
 */
export function SettingsScreen({ open, onClose }: SheetPanelProps) {
  const { instance, network, client, sessionStore } = useGame();
  const { wallet, account, profile } = usePlay();
  const now = useChainNow();
  const queryClient = useQueryClient();
  const refresh = usePlayerRefresh();
  const { mutateAsync: writeContract } = useWriteContract();
  const { mutate: disconnect } = useDisconnect();
  const judge = useConnectors().some(isJudgeConnector);
  const { state, machine } = useTransactionMachine();
  const gas = useSessionGas();
  const topUp = useTopUp();
  const [confirming, setConfirming] = useState<SessionEnding>();

  const busy = isBusy(state);
  // A move of the session key on its way (a cast from another panel) must keep its gas money.
  const moving = useActivityStore((store) => isAnyRunning(store.activities));
  const known = gas.data !== undefined;
  const expiresIn = secondsUntil(profile.sessionExpiry, now);
  // A preview at the current gas price; the return asks the node for its fees again.
  const preview =
    gas.data === undefined
      ? undefined
      : planGasReturn(gas.data.balance, PLAIN_TRANSFER_GAS, {
          maxFeePerGas: gas.data.gasPrice,
          maxPriorityFeePerGas: 0n,
        });

  /** Sends the unused gas back. True when it was sent or nothing was worth sending. */
  const sendBack = async (): Promise<boolean> => {
    const outcome = await runTransaction(machine, {
      action: RETURN_ACTION,
      submit: async () => (await returnUnusedGas({ network, client, account, wallet })).hash,
      confirm: (hash) => client.confirm(hash),
      describeFailure: describeReturnFailure,
    });
    await refresh();
    return outcome.ok || outcome.failure.code === NOTHING_TO_RETURN;
  };

  /** Forgets the key in this browser: the game then asks the wallet for a new one. */
  const forgetKey = async (): Promise<void> => {
    await forgetSessionAccount(sessionStore, {
      chainId: instance.chainId,
      game: instance.game,
      wallet,
    });
    await queryClient.invalidateQueries({ queryKey: ['session-account'] });
  };

  const finish = async (ending: SessionEnding): Promise<void> => {
    setConfirming(undefined);
    // Gas money first, while the key is still here to sign for it.
    if (preview !== undefined && !(await sendBack())) return;
    if (ending === 'end') {
      const revoked = await runTransaction(machine, {
        action: END_ACTION,
        wallet: true,
        submit: () =>
          writeContract({
            ...client.contract,
            functionName: 'setSession',
            args: [zeroAddress, 0n],
          }),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      });
      if (!revoked.ok) return;
    }
    await forgetKey();
    await refresh();
  };

  const confirmation =
    confirming === undefined ? undefined : (
      <div className="dp-confirm">
        <Notice tone="warning">{confirmationText(confirming, preview !== undefined)}</Notice>
        <div className="dp-confirm__actions">
          <Button tone="danger" disabled={moving} onClick={() => void finish(confirming)}>
            {confirming === 'end' ? 'End the session' : 'Forget the key'}
          </Button>
          <Button
            tone="quiet"
            onClick={() => {
              setConfirming(undefined);
            }}
          >
            Keep it
          </Button>
        </div>
      </div>
    );

  return (
    <Sheet open={open} onClose={onClose} title="Settings" footer={confirmation}>
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
      {topUp.state.failure === undefined ? null : (
        <Notice tone="error">
          {topUp.state.failure.message} {topUp.state.failure.hint}
        </Notice>
      )}
      {gas.isError ? (
        <Notice tone="error">The session key balance could not be read. Trying again.</Notice>
      ) : null}
      {state.phase === 'awaitingSignature' ? <Spinner label="Waiting for your wallet" /> : null}

      <section className="dp-shelf" aria-label="Session">
        <h3 className="dp-section">Session</h3>
        <RowList label="Session">
          <Row
            icon={<WalletIcon />}
            label="Wallet"
            meta={judge ? 'Judge wallet' : undefined}
            value={shortAddress(wallet)}
            action={
              <Button
                tone="quiet"
                onClick={() => {
                  disconnect();
                }}
              >
                {judge ? 'Leave' : 'Disconnect'}
              </Button>
            }
          />
          <Row
            label="Session key"
            meta={expiresIn > 0 ? `Expires in ${formatDuration(expiresIn)}` : 'Expired'}
            value={shortAddress(account.address)}
          />
          <Row
            label="Gas"
            meta={gas.data === undefined ? undefined : `${formatEth(gas.data.balance)} ETH`}
            value={gas.data === undefined ? undefined : castsLeft(gas.data.moves)}
            unit={gas.data === undefined ? undefined : 'casts'}
            action={gas.data?.low === true ? <TopUpButton topUp={topUp} /> : undefined}
          />
          <Row
            label="Unused gas"
            value={preview === undefined ? '0' : formatEth(preview.value)}
            unit="ETH"
            action={
              <Button
                tone="quiet"
                busy={busy}
                disabled={preview === undefined || moving}
                aria-label="Return unused gas"
                onClick={() => void sendBack()}
              >
                Return
              </Button>
            }
          />
        </RowList>
        <div className="dp-actions">
          <Button
            tone="danger"
            busy={busy}
            disabled={!known || moving}
            onClick={() => {
              setConfirming('end');
            }}
          >
            End this session
          </Button>
          <Button
            tone="quiet"
            busy={busy}
            disabled={!known || moving}
            onClick={() => {
              setConfirming('forget');
            }}
          >
            Forget the key in this browser
          </Button>
        </div>
      </section>

      <section className="dp-shelf" aria-label="Season">
        <h3 className="dp-section">Season</h3>
        <RowList label="Season">
          <Row label="Season" value={seasonLabel(instance.season)} />
          <Row
            label="Network"
            meta={network.encrypted ? undefined : 'Nothing is encrypted here'}
            value={network.name === 'sepolia' ? 'Sepolia' : 'Local chain'}
          />
        </RowList>
      </section>
      <SyncSettings />
      <AudioSettings />
      <GraphicsSettings />
      <ControlSettings />
      <AboutSettings onLeave={onClose} />
    </Sheet>
  );
}
