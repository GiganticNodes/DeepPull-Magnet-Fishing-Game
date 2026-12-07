import { describe, expect, it } from 'vitest';

import { describeFailure } from './errors.ts';

/** An error shaped like the ones viem throws: the reason sits somewhere in the cause chain. */
function viemError(name: string, extra: Record<string, unknown> = {}, cause?: unknown): Error {
  const error = new Error(`${name} happened`);
  error.name = name;
  Object.assign(error, extra);
  if (cause !== undefined) (error as { cause?: unknown }).cause = cause;
  return error;
}

function revert(errorName: string, args: readonly unknown[] = []): Error {
  const reverted = viemError('ContractFunctionRevertedError', { data: { errorName, args } });
  return viemError('ContractFunctionExecutionError', {}, reverted);
}

describe('describeFailure', () => {
  it('explains a contract error in words and says what to do', () => {
    const failure = describeFailure(revert('OutOfReach', [60, 64]));
    expect(failure.code).toBe('OutOfReach');
    expect(failure.message).toBe('Your cable does not reach that far from where you stand.');
    expect(failure.hint).toBe('Walk along the bank, or buy a longer cable at the workshop.');
  });

  it('knows the contract errors of the core loop', () => {
    for (const name of [
      'NotArrived',
      'CastTooSoon',
      'NotEnoughFuel',
      'OutOfReach',
      'NotAShoreCell',
      'ToolNotOwned',
      'NotInTown',
      'NotAtLake',
      'PurchasePending',
      'PrerequisiteMissing',
      'GamePaused',
      'SeasonEnded',
      'PlayerCapReached',
      'AlreadyRegistered',
      'NotAPlayer',
    ]) {
      const failure = describeFailure(revert(name));
      expect(failure.code, name).toBe(name);
      expect(failure.message.length, name).toBeGreaterThan(10);
      expect(failure.message, name).not.toContain(name);
    }
  });

  it('knows the contract errors of the town systems and the reveal', () => {
    for (const name of [
      'RecordSold',
      'AlreadyOpened',
      'NoScanCharge',
      'MapsNotAllowedHere',
      'MissionNotComplete',
      'CosmeticDoesNotFit',
      'AlreadyExhibited',
      'ExhibitNotRequested',
      'SeasonNotOver',
      'RevealOutOfOrder',
      'RecordNotRevealed',
    ]) {
      const failure = describeFailure(revert(name));
      expect(failure.code, name).toBe(name);
      expect(failure.message, name).not.toContain('refused this action');
    }
  });

  it('names a contract error it has no words for', () => {
    const failure = describeFailure(revert('SomethingNew'));
    expect(failure.code).toBe('SomethingNew');
    expect(failure.message).toBe('The game refused this action (SomethingNew).');
  });

  it('recognizes a declined wallet request', () => {
    const byName = describeFailure(
      viemError('TransactionExecutionError', {}, viemError('UserRejectedRequestError')),
    );
    const byCode = describeFailure(viemError('ProviderRpcError', { code: 4001 }));
    for (const failure of [byName, byCode]) {
      expect(failure.code).toBe('Rejected');
      expect(failure.message).toBe('The wallet request was declined.');
    }
  });

  it('recognizes an account without gas money', () => {
    const failure = describeFailure(
      viemError('TransactionExecutionError', {}, viemError('InsufficientFundsError')),
    );
    expect(failure.code).toBe('OutOfGas');
    expect(failure.hint).toContain('Top up');
  });

  it('never shows raw error text for anything else', () => {
    for (const thrown of [new Error('socket hang up at 10.0.0.1'), 'boom', undefined]) {
      const failure = describeFailure(thrown);
      expect(failure.code).toBe('Unknown');
      expect(failure.message).toBe('Something went wrong. Nothing was changed.');
    }
  });
});
