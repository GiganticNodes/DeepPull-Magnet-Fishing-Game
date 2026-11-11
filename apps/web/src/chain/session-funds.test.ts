import { parseEther, parseGwei } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  NOTHING_TO_RETURN,
  NothingToReturnError,
  PLAIN_TRANSFER_GAS,
  RETURN_FEE_FACTOR,
  checkSessionFunds,
  describeReturnFailure,
  planGasReturn,
} from './session-funds.ts';

const FEES = { maxFeePerGas: parseGwei('10'), maxPriorityFeePerGas: parseGwei('1') };

describe('planGasReturn', () => {
  it('sends the balance less the most the transfer can cost at the fee with its margin', () => {
    const balance = parseEther('0.05');
    const plan = planGasReturn(balance, PLAIN_TRANSFER_GAS, FEES);
    const maxFeePerGas = FEES.maxFeePerGas * RETURN_FEE_FACTOR;
    expect(plan).toEqual({
      value: balance - PLAIN_TRANSFER_GAS * maxFeePerGas,
      gas: PLAIN_TRANSFER_GAS,
      maxFeePerGas,
      maxPriorityFeePerGas: FEES.maxPriorityFeePerGas,
    });
    // The node accepts it: value plus the highest fee is exactly the balance.
    if (plan === undefined) throw new Error('A plan was expected.');
    expect(plan.value + plan.gas * plan.maxFeePerGas).toBe(balance);
  });

  it('returns nothing when the transfer would cost about as much as it returns', () => {
    const fee = PLAIN_TRANSFER_GAS * FEES.maxFeePerGas * RETURN_FEE_FACTOR;
    expect(planGasReturn(0n, PLAIN_TRANSFER_GAS, FEES)).toBeUndefined();
    expect(planGasReturn(fee, PLAIN_TRANSFER_GAS, FEES)).toBeUndefined();
    expect(planGasReturn(2n * fee, PLAIN_TRANSFER_GAS, FEES)).toBeUndefined();
    expect(planGasReturn(2n * fee + 1n, PLAIN_TRANSFER_GAS, FEES)?.value).toBe(fee + 1n);
  });

  it('never offers a tip above the fee cap', () => {
    const plan = planGasReturn(parseEther('1'), PLAIN_TRANSFER_GAS, {
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 5n,
    });
    expect(plan?.maxPriorityFeePerGas).toBe(plan?.maxFeePerGas);
  });
});

describe('describeReturnFailure', () => {
  it('says when there was nothing worth returning', () => {
    expect(describeReturnFailure(new NothingToReturnError())).toEqual({
      code: NOTHING_TO_RETURN,
      message: 'The session key holds too little gas money to send back.',
    });
  });

  it('words every other error like any chain call', () => {
    expect(describeReturnFailure(new Error('rpc down')).code).toBe('Unknown');
  });
});

describe('checkSessionFunds', () => {
  it('needs the gas money plus the gas of the transaction at the current price', () => {
    const check = checkSessionFunds({
      balance: parseEther('1'),
      gasMoney: parseEther('0.05'),
      gasBudget: 500_000n,
      gasPrice: parseGwei('2'),
    });
    expect(check).toEqual({
      needed: parseEther('0.05') + 500_000n * parseGwei('2'),
      gasCost: 500_000n * parseGwei('2'),
      enough: true,
    });
  });

  it('is short by a single wei', () => {
    const gasMoney = parseEther('0.05');
    const gasCost = 500_000n * parseGwei('2');
    const base = { gasMoney, gasBudget: 500_000n, gasPrice: parseGwei('2') };
    expect(checkSessionFunds({ ...base, balance: gasMoney + gasCost }).enough).toBe(true);
    expect(checkSessionFunds({ ...base, balance: gasMoney + gasCost - 1n }).enough).toBe(false);
    expect(checkSessionFunds({ ...base, balance: 0n }).enough).toBe(false);
  });
});
