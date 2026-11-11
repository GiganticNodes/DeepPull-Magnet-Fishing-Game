import { Badge, Button, Notice } from '@deeppull/ui';
import { useQuery } from '@tanstack/react-query';
import { formatEther } from 'viem';
import { useSendTransaction } from 'wagmi';

import { SESSION_GAS_MONEY, SESSION_GAS_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { describeGas, isGasLow, movesLeft } from '../../systems/session-gas.ts';

/**
 * The gas money of the session key: how many casts it still pays for, and a top up from the
 * wallet when it runs low. The top up is a plain transfer, one of the few wallet popups.
 */
export function SessionGas() {
  const { client, network } = useGame();
  const { account } = usePlay();
  const refresh = usePlayerRefresh();
  const { mutateAsync: sendTransaction } = useSendTransaction();
  const { state, machine } = useTransactionMachine();
  const amount = SESSION_GAS_MONEY[network.name];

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

  if (gas.data === undefined) return null;
  const moves = movesLeft(gas.data.balance, gas.data.gasPrice);
  const low = isGasLow(moves);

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

  return (
    <div className="dp-stack">
      <p className="dp-row">
        <Badge tone={low ? 'danger' : 'neutral'}>{describeGas(moves)}</Badge>
        {low ? (
          <Button tone="quiet" busy={isBusy(state)} onClick={() => void topUp()}>
            Top up {formatEther(amount)} ETH
          </Button>
        ) : null}
      </p>
      {low ? (
        <Notice tone="warning">
          The session key pays the gas for your moves and is running low. A top up is a plain
          transfer from your wallet.
        </Notice>
      ) : null}
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
    </div>
  );
}
