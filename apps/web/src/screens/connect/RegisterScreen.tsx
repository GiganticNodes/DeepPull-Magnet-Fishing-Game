import { Button, Notice, Row, Spinner } from '@deeppull/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useWriteContract } from 'wagmi';

import { SESSION_GAS_MONEY, SESSION_SECONDS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { sweepRetiredKey } from '../../chain/retired-keys.ts';
import { generateSessionKey, retiredScope } from '../../chain/session-account.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { formatDuration } from '../../lib/format.ts';
import { Step } from '../Step.tsx';
import { FundsCheck, useSessionFunds } from './FundsCheck.tsx';
import { WalletExit } from './WalletExit.tsx';

export interface RegisterScreenProps {
  readonly wallet: `0x${string}`;
  /** `register` for a new angler, `renew` when the browser holds no valid session key. */
  readonly mode: 'register' | 'renew';
}

const COPY = {
  register: {
    title: 'Join the season',
    lead: 'Your wallet signs once, then a session key in this browser plays for you.',
    action: 'Start fishing',
  },
  renew: {
    title: 'Renew your session',
    lead: 'This browser holds no session key for your angler.',
    action: 'Renew the session',
  },
} as const;

/**
 * Registers the wallet, or gives it a new session key. This is one of the few moments the
 * wallet is asked to sign: after it, the session key plays without a popup. The key holds gas
 * money only and can never read the player's coins or catches. "Use another wallet" goes back to
 * the title screen, with funds or without, but never while the wallet transaction is on its way.
 */
export function RegisterScreen({ wallet, mode }: RegisterScreenProps) {
  const { instance, network, client, sessionStore } = useGame();
  const { mutateAsync: writeContract } = useWriteContract();
  const queryClient = useQueryClient();
  const { state, machine } = useTransactionMachine();
  const funds = useSessionFunds(wallet, mode);
  const gasMoney = SESSION_GAS_MONEY[network.name];
  const copy = COPY[mode];

  const start = async (): Promise<void> => {
    const scope = { chainId: instance.chainId, game: instance.game, wallet };
    // A key this browser held before, expired or replaced: its gas money goes back afterwards.
    const previousKey = await sessionStore.load(scope);
    const outcome = await runTransaction(machine, {
      action: mode,
      wallet: true,
      submit: async () => {
        const session = generateSessionKey();
        const expiry = BigInt((await client.chainTime()) + SESSION_SECONDS);
        const hash = await writeContract({
          ...client.contract,
          functionName: mode === 'register' ? 'register' : 'setSession',
          args: [session.account.address, expiry],
          value: gasMoney,
        });
        // The wallet has signed: from now on this key is the one the contract will accept. The
        // old one is kept apart until its gas money is back in the wallet.
        if (previousKey !== undefined) await sessionStore.save(retiredScope(scope), previousKey);
        await sessionStore.save(scope, session.privateKey);
        return hash;
      },
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok && previousKey !== undefined) {
      // The old key signs its own transfer, so no wallet popup. A failure keeps the key for a
      // later try at the next visit.
      await sweepRetiredKey({ network, client, sessionStore, scope }).catch(() => undefined);
    }
    await queryClient.invalidateQueries({ queryKey: ['player'] });
    await queryClient.invalidateQueries({ queryKey: ['session-account'] });
  };

  const busy = isBusy(state);
  return (
    <Step
      title={copy.title}
      lead={copy.lead}
      exit={<WalletExit disabled={busy} />}
      action={
        <Button busy={busy} disabled={funds.check?.enough === false} onClick={() => void start()}>
          {copy.action}
        </Button>
      }
    >
      <FundsCheck wallet={wallet} funds={funds}>
        <Row label="Session" value={formatDuration(SESSION_SECONDS)} />
      </FundsCheck>
      {state.phase === 'awaitingSignature' ? <Spinner label="Waiting for your wallet" /> : null}
      {state.phase === 'pending' ? <Spinner label="Waiting for the transaction" /> : null}
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
    </Step>
  );
}
