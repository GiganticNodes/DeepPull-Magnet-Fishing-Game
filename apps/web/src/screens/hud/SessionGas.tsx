import { Button, Notice } from '@deeppull/ui';
import { useQuery } from '@tanstack/react-query';
import { formatEther } from 'viem';
import { useSendTransaction } from 'wagmi';

import { SESSION_GAS_MONEY, SESSION_GAS_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction, type TransactionState } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { describeGas, isGasLow, movesLeft } from '../../systems/session-gas.ts';

/** The gas money of the session key at the current gas price (PRD 13.4). */
export interface SessionGasView {
  readonly balance: bigint;
  readonly gasPrice: bigint;
  /** Casts the balance pays for. */
  readonly moves: number;
  readonly low: boolean;
}

/** Reads the balance of the session key and the gas price, again every few seconds. */
export function useSessionGas(): {
  readonly data: SessionGasView | undefined;
  readonly isError: boolean;
} {
  const { client } = useGame();
  const { account } = usePlay();
  const gas = useQuery({
    queryKey: ['session-gas', account.address],
    queryFn: async () => {
      const [balance, gasPrice] = await Promise.all([
        client.publicClient.getBalance({ address: account.address }),
        client.publicClient.getGasPrice(),
      ]);
      return { balance, gasPrice };
    },
    refetchInterval: SESSION_GAS_REFRESH_MS,
  });
  if (gas.data === undefined) return { data: undefined, isError: gas.isError };
  const moves = movesLeft(gas.data.balance, gas.data.gasPrice);
  return { data: { ...gas.data, moves, low: isGasLow(moves) }, isError: gas.isError };
}

/**
 * A top up of the session key from the wallet: a plain transfer, one of the few wallet popups.
 */
export function useTopUp(): {
  readonly state: TransactionState;
  readonly amount: bigint;
  readonly topUp: () => Promise<void>;
} {
  const { client, network } = useGame();
  const { account } = usePlay();
  const refresh = usePlayerRefresh();
  const { mutateAsync: sendTransaction } = useSendTransaction();
  const { state, machine } = useTransactionMachine();
  const amount = SESSION_GAS_MONEY[network.name];

  const topUp = async (): Promise<void> => {
    await runTransaction(machine, {
      action: 'topUp',
      wallet: true,
      submit: () => sendTransaction({ to: account.address, value: amount }),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    await refresh();
  };
  return { state, amount, topUp };
}

/** The top up button, with the amount it sends. */
export function TopUpButton({ topUp }: { readonly topUp: ReturnType<typeof useTopUp> }) {
  return (
    <Button tone="quiet" busy={isBusy(topUp.state)} onClick={() => void topUp.topUp()}>
      Top up {formatEther(topUp.amount)} ETH
    </Button>
  );
}

/**
 * The warning of the HUD when the session key runs low on gas, with the top up (PRD 13.4).
 * Nothing shows while there is gas for enough casts.
 */
export function GasWarning() {
  const gas = useSessionGas();
  const topUp = useTopUp();
  if (!gas.data?.low) return null;
  return (
    <div className="dp-hud__alert">
      <Notice tone="warning">{describeGas(gas.data.moves)}</Notice>
      <TopUpButton topUp={topUp} />
      {topUp.state.failure === undefined ? null : (
        <Notice tone="error">
          {topUp.state.failure.message} {topUp.state.failure.hint}
        </Notice>
      )}
    </div>
  );
}
