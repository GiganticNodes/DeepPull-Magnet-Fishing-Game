import { Notice, Row, RowList, Spinner } from '@deeppull/ui';
import { useCallback, useState, type ReactNode } from 'react';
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
import { GasMoneyDialog, GasMoneyInfoButton } from './GasMoneyInfo.tsx';

/** The funds check of a wallet before it sets up a session (PRD 8.19, step 2). */
export interface SessionFunds {
  /** What is set up: `register` for a new angler, `renew` for a new session key. */
  readonly mode: keyof typeof SESSION_SETUP_GAS;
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
    mode,
    balance: balance.data?.value,
    check,
    failed: balance.isError || gasPrice.isError,
  };
}

/**
 * What setting up costs against what the wallet holds, as values. When it is too little on
 * Sepolia, two faucets are linked; a local node funds its accounts, so it needs none. The "i"
 * tile on the cost row opens why it takes ETH, with the same numbers.
 *
 * @param children Rows to show before the costs, such as how long the session lasts.
 */
export function FundsCheck({
  wallet,
  funds,
  children,
}: {
  readonly wallet: `0x${string}`;
  readonly funds: SessionFunds;
  readonly children?: ReactNode;
}) {
  const { network } = useGame();
  const gasMoney = SESSION_GAS_MONEY[network.name];
  const { check, balance } = funds;
  const [infoOpener, setInfoOpener] = useState<HTMLElement>();
  const closeInfo = useCallback(() => {
    setInfoOpener(undefined);
  }, []);

  const faucetsShown =
    network.name === 'sepolia' &&
    !funds.failed &&
    check !== undefined &&
    balance !== undefined &&
    !check.enough;
  // The tile sits on the total once it is known, on the gas money before; the dialog stays
  // open while it moves.
  const info = <GasMoneyInfoButton onOpen={setInfoOpener} />;
  const rows = (
    <>
      <RowList label="Setting up">
        {children}
        <Row
          label="Gas money"
          value={formatEth(gasMoney)}
          unit="ETH"
          action={check === undefined ? info : undefined}
        />
        {check === undefined ? null : (
          <Row
            label="In all, about"
            value={formatEth(check.needed, 'up')}
            unit="ETH"
            action={info}
          />
        )}
        {balance === undefined ? null : (
          <Row label="Your wallet" value={formatEth(balance)} unit="ETH" />
        )}
      </RowList>
      <GasMoneyDialog
        opener={infoOpener}
        onClose={closeInfo}
        facts={{ network: network.name, mode: funds.mode, gasMoney, check, faucetsShown }}
      />
    </>
  );

  if (funds.failed) {
    return (
      <>
        {rows}
        <Notice tone="warning">Your wallet balance could not be read. You can still try.</Notice>
      </>
    );
  }
  if (check === undefined || balance === undefined) {
    return (
      <>
        {rows}
        <Spinner label="Checking your wallet" />
      </>
    );
  }
  if (check.enough) return rows;

  const missing = formatEth(check.needed - balance, 'up');
  if (network.name !== 'sepolia') {
    return (
      <>
        {rows}
        <Notice tone="warning">Send about {missing} ETH to this wallet from a node account.</Notice>
      </>
    );
  }
  return (
    <>
      {rows}
      <Notice tone="warning">Add about {missing} Sepolia ETH to this wallet.</Notice>
      <p className="dp-address">
        <code>{wallet}</code>
      </p>
      <ul className="dp-links" aria-label="Faucets">
        {SEPOLIA_FAUCETS.map((faucet) => (
          <li key={faucet.url}>
            <a href={faucet.url} target="_blank" rel="noopener noreferrer">
              {faucet.name}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
