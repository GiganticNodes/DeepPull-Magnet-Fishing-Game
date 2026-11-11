import { describe, expect, it } from 'vitest';

import { TRANSACTION_GAS_CAP, contractErrorName, gasLimitFor } from '../src/node.ts';

/** An error as viem reports a contract revert, wrapped like a failed write. */
function revert(errorName: string): Error {
  const inner = Object.assign(new Error('reverted'), {
    name: 'ContractFunctionRevertedError',
    data: { errorName },
  });
  return Object.assign(new Error('execution reverted'), {
    name: 'ContractFunctionExecutionError',
    cause: inner,
  });
}

describe('gasLimitFor', () => {
  it('adds a quarter of headroom', () => {
    expect(gasLimitFor(8_000_000n)).toBe(10_000_000n);
  });

  it('never asks for more than a transaction may use', () => {
    expect(gasLimitFor(15_000_000n)).toBe(TRANSACTION_GAS_CAP);
    expect(TRANSACTION_GAS_CAP).toBe(16_777_216n);
  });
});

describe('contractErrorName', () => {
  it('finds the custom error in the cause chain', () => {
    expect(contractErrorName(revert('CastTooSoon'))).toBe('CastTooSoon');
  });

  it('is undefined for any other failure', () => {
    expect(contractErrorName(new Error('network down'))).toBeUndefined();
    expect(contractErrorName('text')).toBeUndefined();
    expect(contractErrorName(null)).toBeUndefined();
    expect(
      contractErrorName(Object.assign(new Error('x'), { name: 'ContractFunctionRevertedError' })),
    ).toBeUndefined();
  });

  it('stops at a cause chain that loops', () => {
    const looping: { name: string; cause?: unknown } = { name: 'Error' };
    looping.cause = looping;
    expect(contractErrorName(looping)).toBeUndefined();
  });
});
