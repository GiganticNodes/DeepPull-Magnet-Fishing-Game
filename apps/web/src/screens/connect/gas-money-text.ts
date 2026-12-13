import type { NetworkName } from '@deeppull/fhe-client';

import type { SessionFundsCheck } from '../../chain/session-funds.ts';
import { formatEth } from '../../lib/eth.ts';

/** The name of the info button beside the setup cost. */
export const GAS_MONEY_INFO_LABEL = 'Why do I need ETH?';

/** What the explanation of the setup cost is built from: the values the funds check shows. */
export interface GasMoneyFacts {
  readonly network: NetworkName;
  /** `register` for a new angler, `renew` for a new session key. */
  readonly mode: 'register' | 'renew';
  /** ETH the setup sends to the session key (`SESSION_GAS_MONEY`), in wei. */
  readonly gasMoney: bigint;
  /** The funds check, once the balance and the gas price are read. */
  readonly check: SessionFundsCheck | undefined;
  /** True when the faucet links show under the funds check. */
  readonly faucetsShown: boolean;
}

/**
 * Why setting up a session takes ETH, line by line (PRD 13.4). Each line follows the code:
 * `register` and `setSession` forward their value to the session key in the same transaction
 * (`PlayerLogic._setSession`), every gameplay move is sent and paid by that key, the total is
 * the gas money plus the fee budget of the setup (`checkSessionFunds`), Settings returns unused
 * gas (`returnUnusedGas`), and a low key gets a top up of the same gas money (`useTopUp`).
 */
export function gasMoneyLines(facts: GasMoneyFacts): readonly string[] {
  const { network, mode, gasMoney, check, faucetsShown } = facts;
  const money = `${formatEth(gasMoney)} ETH`;
  const sepolia = network === 'sepolia';
  return [
    `Every move that changes the game, such as travelling, casting, selling, and buying, is ${
      sepolia ? 'a Sepolia transaction' : 'a transaction on the local chain'
    } and costs gas.`,
    `Your wallet signs once to ${mode === 'register' ? 'join' : 'renew the session'}. That same transaction sends ${money} of gas money to a session key kept in this browser, so your moves need no wallet popup.`,
    check === undefined
      ? 'In all, you need the gas money plus the fee of this transaction.'
      : `In all, about ${formatEth(check.needed, 'up')} ETH: the gas money plus about ${formatEth(check.gasCost, 'up')} ETH for the fee of this transaction.`,
    `Gas money the session key does not spend stays yours: Settings sends it back to your wallet. When it runs low, the game offers a top up of ${money}.`,
    sepolia
      ? `Sepolia ETH is free test ETH from a faucet${faucetsShown ? ', like the links below' : ''}. It has no real value.`
      : 'The local chain runs on test ETH from the node accounts. It has no real value.',
  ];
}
