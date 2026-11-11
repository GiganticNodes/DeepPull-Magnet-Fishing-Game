import { Badge, Button, Notice, Panel, Spinner, type ButtonTone } from '@deeppull/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { zeroAddress } from 'viem';
import { useWriteContract } from 'wagmi';

import { SESSION_GAS_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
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
import { SessionGas } from '../hud/SessionGas.tsx';
import { AudioSettings } from './AudioSettings.tsx';
import { ControlSettings } from './ControlSettings.tsx';
import { GraphicsSettings } from './GraphicsSettings.tsx';
import { confirmationText, type SessionEnding } from './settings-text.ts';

const RETURN_ACTION = 'returnGas';
const END_ACTION = 'endSession';

/** One action of the settings with a line that says what it does. */
function SettingAction(props: {
  readonly label: string;
  readonly hint: string;
  readonly tone: ButtonTone;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const hintId = useId();
  return (
    <div className="dp-stack">
      <Button
        tone={props.tone}
        busy={props.busy}
        disabled={props.disabled}
        aria-describedby={hintId}
        onClick={props.onClick}
      >
        {props.label}
      </Button>
      <span id={hintId} className="dp-settings__hint">
        {props.hint}
      </span>
    </div>
  );
}

/**
 * The settings of the session key (PRD 13.4 and 14): when it expires, the gas it holds, a top
 * up, "Return unused gas", ending the session from the wallet, and forgetting the key in this
 * browser. Only "End this session" opens the wallet: the return is signed by the session key.
 * A key is never forgotten while it still holds gas money worth sending back.
 */
export function SettingsScreen() {
  const { instance, network, client, sessionStore } = useGame();
  const { wallet, account, profile } = usePlay();
  const now = useChainNow();
  const queryClient = useQueryClient();
  const refresh = usePlayerRefresh();
  const { mutateAsync: writeContract } = useWriteContract();
  const { state, machine } = useTransactionMachine();
  const [confirming, setConfirming] = useState<SessionEnding>();
  const [returned, setReturned] = useState<bigint>();

  const funds = useQuery({
    queryKey: ['session-gas', account.address, 'balance'],
    queryFn: async () => {
      const [balance, gasPrice] = await Promise.all([
        client.publicClient.getBalance({ address: account.address }),
        client.publicClient.getGasPrice(),
      ]);
      return { balance, gasPrice };
    },
    refetchInterval: SESSION_GAS_REFRESH_MS,
  });

  const busy = isBusy(state);
  // A move of the session key on its way (a cast from another panel) must keep its gas money.
  const moving = useActivityStore((store) => isAnyRunning(store.activities));
  const known = funds.data !== undefined;
  const expiresIn = secondsUntil(profile.sessionExpiry, now);
  // A preview at the current gas price; the return asks the node for its fees again.
  const preview =
    funds.data === undefined
      ? undefined
      : planGasReturn(funds.data.balance, PLAIN_TRANSFER_GAS, {
          maxFeePerGas: funds.data.gasPrice,
          maxPriorityFeePerGas: 0n,
        });

  /** Sends the unused gas back. True when it was sent or nothing was worth sending. */
  const sendBack = async (): Promise<boolean> => {
    let value = 0n;
    const outcome = await runTransaction(machine, {
      action: RETURN_ACTION,
      submit: async () => {
        const sent = await returnUnusedGas({ network, client, account, wallet });
        value = sent.value;
        return sent.hash;
      },
      confirm: (hash) => client.confirm(hash),
      describeFailure: describeReturnFailure,
    });
    setReturned(outcome.ok ? value : undefined);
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

  return (
    <Panel title="Settings">
      <AudioSettings />
      <GraphicsSettings />
      <ControlSettings />
      <h3 className="dp-section">Session key</h3>
      <p>
        Your moves are sent by a session key that lives in this browser. It holds gas money only,
        and it can never read your coins or your catches.
      </p>
      <p className="dp-row">
        <Badge>Key {shortAddress(account.address)}</Badge>
        <Badge tone={expiresIn > 0 ? 'good' : 'danger'}>
          {expiresIn > 0 ? `Expires in ${formatDuration(expiresIn)}` : 'Expired'}
        </Badge>
        {funds.data === undefined ? null : <Badge>Holds {formatEth(funds.data.balance)} ETH</Badge>}
      </p>
      {funds.isError ? (
        <Notice tone="error">The balance of the session key could not be read.</Notice>
      ) : known ? null : (
        <Spinner label="Reading the session key" />
      )}
      <SessionGas />

      <div className="dp-settings">
        <SettingAction
          label="Return unused gas"
          tone="quiet"
          busy={busy}
          disabled={preview === undefined || moving}
          hint={
            preview === undefined
              ? 'There is no gas money worth sending back.'
              : `Sends about ${formatEth(preview.value)} ETH back to your wallet, without a popup. Your next move then needs a top up.`
          }
          onClick={() => void sendBack()}
        />
        <SettingAction
          label="End this session"
          tone="danger"
          busy={busy}
          disabled={!known || moving}
          hint="Your wallet signs once to switch the key off for good."
          onClick={() => {
            setConfirming('end');
          }}
        />
        <SettingAction
          label="Forget the key in this browser"
          tone="quiet"
          busy={busy}
          disabled={!known || moving}
          hint="The key keeps working on chain until it expires, but this browser no longer holds it."
          onClick={() => {
            setConfirming('forget');
          }}
        />
      </div>
      {moving && !busy ? (
        <Notice tone="info">
          A move is still on its way. These actions wait until it is done.
        </Notice>
      ) : null}

      {confirming === undefined ? null : (
        <div className="dp-stack">
          <Notice tone="warning">{confirmationText(confirming, preview !== undefined)}</Notice>
          <p className="dp-row">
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
          </p>
        </div>
      )}

      {returned !== undefined && state.action === RETURN_ACTION && state.phase === 'done' ? (
        <Notice tone="success">
          Sent {formatEth(returned)} ETH back to your wallet. Top up the key before your next move.
        </Notice>
      ) : null}
      {state.phase === 'awaitingSignature' ? <Spinner label="Waiting for your wallet" /> : null}
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
    </Panel>
  );
}
