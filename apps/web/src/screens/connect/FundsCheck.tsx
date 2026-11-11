import { Notice, Spinner } from '@deeppull/ui';
import { useBalance, useGasPrice } from 'wagmi';

import {
  SEPOLIA_FAUCETS,
  SESSION_GAS_MONEY,
  SESSION_SETUP_GAS,
  WALLET_BALANCE_REFRESH_MS,
} from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { checkSessionFunds, type SessionFundsCheck } from '../../chain/session-funds.ts';
import { formatEth } from '../../lib/eth.ts';

/** The funds check of a wallet before it sets up a session (PRD 8.19, step 2). */
export interface SessionFunds {
  /** The wallet balance, once read. */
  readonly balance: bigint | undefined;
  /** Undefined until the balance and the gas price are read. */
  readonly check: SessionFundsCheck | undefined;
  /** True when the balance or the gas price could not be read. The player may still try. */
  readonly failed: boolean;
}

/**
 * Reads the wallet balance and the gas price, again every few seconds so that ETH from a
 * faucet shows up by itself, and checks them against the cost of `register` or `setSession`.
 */
export function useSessionFunds(
  wallet: `0x${string}`,
  mode: keyof typeof SESSION_SETUP_GAS,
): SessionFunds {
  const { network } = useGame();
  const query = { refetchInterval: WALLET_BALANCE_REFRESH_MS };
  const balance = useBalance({ address: wallet, query });
  const gasPrice = useGasPrice({ query });
  const check =
    balance.data === undefined || gasPrice.data === undefined
      ? undefined
      : checkSessionFunds({
          balance: balance.data.value,
          gasMoney: SESSION_GAS_MONEY[network.name],
          gasBudget: SESSION_SETUP_GAS[mode],
          gasPrice: gasPrice.data,
        });
  return {
    balance: balance.data?.value,
    check,
    failed: balance.isError || gasPrice.isError,
  };
}

/**
 * What setting up costs against what the wallet holds. When it is too little on Sepolia, two
 * faucets are linked; a local node funds its accounts, so it needs none.
 */
export function FundsCheck({
  wallet,
  funds,
}: {
  readonly wallet: `0x${string}`;
  readonly funds: SessionFunds;
}) {
  const { network } = useGame();
  if (funds.failed) {
    return (
      <Notice tone="warning">
        Your wallet balance could not be read. You can still try: your wallet checks it too.
      </Notice>
    );
  }
  if (funds.check === undefined || funds.balance === undefined) {
    return <Spinner label="Checking your wallet balance" />;
  }

  const { check, balance } = funds;
  const missing = formatEth(check.needed - balance, 'up');
  return (
    <div className="dp-stack">
      <p>
        Setting up costs about {formatEth(check.needed, 'up')} ETH:{' '}
        {formatEth(SESSION_GAS_MONEY[network.name])} ETH of gas money for the session key and about{' '}
        {formatEth(check.gasCost, 'up')} ETH for this transaction. Your wallet holds{' '}
        {formatEth(balance)} ETH.
      </p>
      {check.enough ? null : network.name === 'sepolia' ? (
        <>
          <Notice tone="warning">
            Your wallet needs about {missing} ETH more. Sepolia ETH is free test money: ask a faucet
            for some, then come back. This screen notices the new balance by itself.
          </Notice>
          <p>
            Your address: <code className="dp-address">{wallet}</code>
          </p>
          <ul className="dp-faucets">
            {SEPOLIA_FAUCETS.map((faucet) => (
              <li key={faucet.url}>
                <a href={faucet.url} target="_blank" rel="noopener noreferrer">
                  {faucet.name}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Notice tone="warning">
          Your wallet needs about {missing} ETH more. Send some from a funded account of the local
          node.
        </Notice>
      )}
    </div>
  );
}
