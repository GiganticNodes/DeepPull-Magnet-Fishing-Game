import { describe, expect, it } from 'vitest';

import {
  describeScriptError,
  fastForwardRefusal,
  redactForLog,
  type NodeIdentity,
} from '../src/script-safety.ts';
import { contractError } from '../src/transactions.ts';

const RPC = 'https://sepolia.example/v3/0123456789abcdef';
const KEY = `0x${'5a'.repeat(32)}`;

const LOCAL: NodeIdentity = {
  network: 'localhost',
  rpcUrl: 'http://127.0.0.1:8552',
  chainId: 31_337,
  clientVersion: 'HardhatNetwork/3.21.2/@nomicfoundation/edr/0.12.0',
};

describe('fastForwardRefusal', () => {
  it('lets a local Hardhat node move its clock', () => {
    expect(fastForwardRefusal(LOCAL)).toBeUndefined();
    expect(fastForwardRefusal({ ...LOCAL, rpcUrl: 'http://localhost:8545' })).toBeUndefined();
  });

  it('refuses Sepolia on every count', () => {
    expect(
      fastForwardRefusal({
        network: 'sepolia',
        rpcUrl: 'https://sepolia.example',
        chainId: 11_155_111,
        clientVersion: 'Geth/v1.15.0',
      }),
    ).toBe('the network is sepolia, not localhost');
    expect(fastForwardRefusal({ ...LOCAL, chainId: 11_155_111 })).toBe(
      'the chain id is 11155111, not 31337',
    );
    expect(fastForwardRefusal({ ...LOCAL, rpcUrl: 'https://sepolia.example' })).toBe(
      'the node does not run on this machine',
    );
    expect(fastForwardRefusal({ ...LOCAL, clientVersion: 'Geth/v1.15.0' })).toBe(
      'the node does not report itself as Hardhat',
    );
  });
});

describe('redactForLog', () => {
  it('blanks out the given secrets and then every URL', () => {
    expect(redactForLog(`Could not reach ${RPC} with ${KEY}`, [RPC, KEY, undefined])).toBe(
      'Could not reach [redacted] with [redacted]',
    );
    expect(redactForLog('failed at https://rpc.example/key123 now')).toBe('failed at <url> now');
  });

  it('leaves short values alone, so a stray empty secret blanks nothing', () => {
    expect(redactForLog('block 1234', ['1234'])).toBe('block 1234');
  });
});

describe('describeScriptError', () => {
  it('names a contract error', () => {
    const error = Object.assign(new Error('execution reverted'), {
      cause: { name: 'ContractFunctionRevertedError', data: { errorName: 'SeasonNotOver' } },
    });
    expect(describeScriptError(error, [RPC])).toBe(
      'The contract refused the call with SeasonNotOver.',
    );
  });

  it('prefers the short message, keeps the first line, and removes URLs', () => {
    const error = Object.assign(new Error(`HTTP request failed.\n\nURL: ${RPC}`), {
      shortMessage: 'HTTP request failed.',
    });
    expect(describeScriptError(error)).toBe('HTTP request failed.');
    expect(describeScriptError(new Error(`fetch failed at ${RPC}`))).toBe('fetch failed at <url>');
  });

  it('copes with things that are not errors', () => {
    expect(describeScriptError('text')).toBe('Unknown error.');
    expect(describeScriptError({})).toBe('Unknown error.');
  });
});

describe('contractError', () => {
  it('returns the name and the public arguments of a revert', () => {
    const error = {
      cause: {
        name: 'ContractFunctionRevertedError',
        data: { errorName: 'CellCoolingDown', args: [1_800_000_900n] },
      },
    };
    expect(contractError(error)).toEqual({ name: 'CellCoolingDown', args: [1_800_000_900n] });
    expect(contractError(new Error('network down'))).toBeUndefined();
  });
});
