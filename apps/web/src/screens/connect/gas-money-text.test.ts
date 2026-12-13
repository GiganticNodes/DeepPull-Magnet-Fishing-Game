import { parseEther } from 'viem';
import { describe, expect, it } from 'vitest';

import { SESSION_GAS_MONEY, SESSION_SETUP_GAS } from '../../app/config.ts';
import { checkSessionFunds } from '../../chain/session-funds.ts';
import { formatEth } from '../../lib/eth.ts';
import { gasMoneyLines } from './gas-money-text.ts';

/** Why setting up takes ETH: the numbers come from the funds check, never from the copy. */

const GAS_MONEY = SESSION_GAS_MONEY.sepolia;
const CHECK = checkSessionFunds({
  balance: 0n,
  gasMoney: GAS_MONEY,
  gasBudget: SESSION_SETUP_GAS.register,
  gasPrice: 2_000_000_000n,
});

describe('gasMoneyLines', () => {
  it('explains a Sepolia registration with the numbers of the funds check and the faucets', () => {
    const lines = gasMoneyLines({
      network: 'sepolia',
      mode: 'register',
      gasMoney: GAS_MONEY,
      check: CHECK,
      faucetsShown: true,
    });
    expect(lines).toEqual([
      'Every move that changes the game, such as travelling, casting, selling, and buying, is a Sepolia transaction and costs gas.',
      `Your wallet signs once to join. That same transaction sends ${formatEth(GAS_MONEY)} ETH of gas money to a session key kept in this browser, so your moves need no wallet popup.`,
      `In all, about ${formatEth(CHECK.needed, 'up')} ETH: the gas money plus about ${formatEth(CHECK.gasCost, 'up')} ETH for the fee of this transaction.`,
      `Gas money the session key does not spend stays yours: Settings sends it back to your wallet. When it runs low, the game offers a top up of ${formatEth(GAS_MONEY)} ETH.`,
      'Sepolia ETH is free test ETH from a faucet, like the links below. It has no real value.',
    ]);
  });

  it('follows the gas money of the config, renewals, an unread check, and the local chain', () => {
    const gasMoney = parseEther('0.07');
    const lines = gasMoneyLines({
      network: 'localhost',
      mode: 'renew',
      gasMoney,
      check: undefined,
      faucetsShown: false,
    });
    expect(lines[0]).toContain('a transaction on the local chain');
    expect(lines[1]).toContain('signs once to renew the session.');
    expect(lines[1]).toContain('sends 0.07 ETH of gas money');
    expect(lines[2]).toBe('In all, you need the gas money plus the fee of this transaction.');
    expect(lines[4]).toBe(
      'The local chain runs on test ETH from the node accounts. It has no real value.',
    );
    expect(lines.join(' ')).not.toContain('—');
  });

  it('names the faucet links only while they show', () => {
    const [, , , , faucet] = gasMoneyLines({
      network: 'sepolia',
      mode: 'register',
      gasMoney: GAS_MONEY,
      check: { ...CHECK, enough: true },
      faucetsShown: false,
    });
    expect(faucet).toBe('Sepolia ETH is free test ETH from a faucet. It has no real value.');
  });
});
