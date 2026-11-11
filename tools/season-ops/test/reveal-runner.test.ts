import { EMPTY_HANDLE, contractErrorName, type PublicValuesProof } from '@deeppull/fhe-client/node';
import type { Address, Hash, Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { runReveal, type RevealCall, type RevealChain } from '../src/reveal-runner.ts';

const ALICE: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CAROL: Address = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

/** An error as viem reports a contract revert. */
function revert(errorName: string): Error {
  return Object.assign(new Error('reverted'), {
    name: 'ContractFunctionRevertedError',
    data: { errorName },
  });
}

function handle(byte: string): Hex {
  return `0x${byte.repeat(32)}`;
}

interface FakePlayer {
  readonly player: Address;
  readonly records: bigint;
  revealed: bigint;
  readonly earnings: Hex;
}

/**
 * A season contract after its end, with the reveal rules of `RevealLogic`. `before` holds what
 * other people do right before one of our transactions arrives, by call number.
 */
class FakeSeason {
  scoresRevealed = false;
  scoresPublished = false;
  readonly players: FakePlayer[];
  readonly sent: RevealCall[] = [];
  readonly before = new Map<number, () => void>();
  /** Calls whose transaction is mined but reverts. */
  readonly revertOnChain = new Set<number>();
  readonly prove = vi.fn<(handles: readonly Hex[]) => Promise<PublicValuesProof>>((handles) =>
    Promise.resolve({
      values: handles.map(() => 1n),
      abiEncodedCleartexts: '0xc1ea',
      decryptionProof: '0x9f00',
    }),
  );
  private attempts = 0;

  constructor(players: readonly Omit<FakePlayer, 'revealed'>[]) {
    this.players = players.map((player) => ({ ...player, revealed: 0n }));
  }

  private find(address: Address): FakePlayer {
    const player = this.players.find((candidate) => candidate.player === address);
    if (player === undefined) throw new Error('unknown player');
    return player;
  }

  /** What the contract does with a call, or the error it refuses it with. */
  apply(call: RevealCall): void {
    switch (call.kind) {
      case 'revealScores':
        if (this.scoresRevealed) throw revert('ScoresAlreadyRevealed');
        this.scoresRevealed = true;
        return;
      case 'publishScores':
        if (!this.scoresRevealed) throw revert('ScoresNotRevealed');
        if (this.scoresPublished) throw revert('ScoresAlreadyPublished');
        this.scoresPublished = true;
        return;
      case 'revealRecords': {
        if (call.count < 1 || call.count > 40) throw revert('InvalidRevealBatch');
        const player = this.find(call.player);
        if (call.fromRecord !== player.revealed) throw revert('RevealOutOfOrder');
        const wanted = call.fromRecord + BigInt(call.count);
        const end = wanted > player.records ? player.records : wanted;
        if (end === call.fromRecord) throw revert('NothingToReveal');
        player.revealed = end;
      }
    }
  }

  chain(): RevealChain {
    return {
      readState: () =>
        Promise.resolve({
          scoresRevealed: this.scoresRevealed,
          scoresPublished: this.scoresPublished,
        }),
      readPlayers: () => Promise.resolve(this.players.map((player) => player.player)),
      readRecordCount: (player) => Promise.resolve(this.find(player).records),
      readRevealed: (player) => Promise.resolve(this.find(player).revealed),
      readEarningsHandle: (player) => Promise.resolve(this.find(player).earnings),
      prove: this.prove,
      send: (call) => {
        this.attempts += 1;
        this.before.get(this.attempts)?.();
        const reverts = this.revertOnChain.has(this.attempts);
        // The estimate runs the call first: a refused call throws before anything is sent.
        if (!reverts) this.apply(call);
        this.sent.push(call);
        return Promise.resolve(
          `0x${(reverts ? 'ee' : '00').repeat(31)}${this.sent.length.toString(16).padStart(2, '0')}` as Hash,
        );
      },
      confirm: (hash) =>
        hash.startsWith('0xee')
          ? Promise.reject(new Error(`Transaction ${hash} was mined and reverted.`))
          : Promise.resolve({ blockNumber: 7n, gasUsed: 100_000n }),
      errorName: contractErrorName,
    };
  }

  kinds(): string[] {
    return this.sent.map((call) =>
      call.kind === 'revealRecords'
        ? `${call.player === ALICE ? 'alice' : call.player === BOB ? 'bob' : 'carol'} ${call.fromRecord}+${call.count}`
        : call.kind,
    );
  }
}

function season(): FakeSeason {
  return new FakeSeason([
    { player: ALICE, records: 95n, earnings: handle('a1') },
    { player: BOB, records: 3n, earnings: EMPTY_HANDLE },
    { player: CAROL, records: 0n, earnings: handle('c3') },
  ]);
}

function run(fake: FakeSeason, maxSteps?: number) {
  const lines: string[] = [];
  const outcome = runReveal(fake.chain(), (line) => lines.push(line), { maxSteps });
  return { outcome, lines };
}

describe('runReveal', () => {
  it('reveals and publishes the scores, then every record in order', async () => {
    const fake = season();
    const { outcome, lines } = run(fake);
    await expect(outcome).resolves.toEqual({
      complete: true,
      stopped: false,
      sent: 6,
      remaining: 0,
    });
    expect(fake.kinds()).toEqual([
      'revealScores',
      'publishScores',
      'alice 0+40',
      'alice 40+40',
      'alice 80+15',
      'bob 0+3',
    ]);
    expect(fake.players.map((player) => player.revealed)).toEqual([95n, 3n, 0n]);
    expect(lines.at(-1)).toMatch(/complete/);
  });

  it('proves the earnings of the players who sold only, in registration order', async () => {
    const fake = season();
    await run(fake).outcome;
    expect(fake.prove).toHaveBeenCalledTimes(1);
    expect(fake.prove).toHaveBeenCalledWith([handle('a1'), handle('c3')]);
    const publish = fake.sent.find((call) => call.kind === 'publishScores');
    expect(publish).toEqual({
      kind: 'publishScores',
      abiEncodedCleartexts: '0xc1ea',
      decryptionProof: '0x9f00',
    });
  });

  it('publishes without a proof when nobody sold', async () => {
    const fake = new FakeSeason([{ player: BOB, records: 0n, earnings: EMPTY_HANDLE }]);
    await run(fake).outcome;
    expect(fake.prove).not.toHaveBeenCalled();
    expect(fake.sent).toContainEqual({
      kind: 'publishScores',
      abiEncodedCleartexts: '0x',
      decryptionProof: '0x',
    });
  });

  it('stops after the first batch when asked, and the next run sends only what is missing', async () => {
    const fake = season();
    const first = run(fake, 3);
    await expect(first.outcome).resolves.toEqual({
      complete: false,
      stopped: true,
      sent: 3,
      remaining: 3,
    });
    expect(first.lines.at(-1)).toMatch(/Run the same command again/);

    const second = run(fake);
    await expect(second.outcome).resolves.toMatchObject({ complete: true, sent: 3 });
    expect(fake.kinds()).toEqual([
      'revealScores',
      'publishScores',
      'alice 0+40',
      'alice 40+40',
      'alice 80+15',
      'bob 0+3',
    ]);
    expect(second.lines[0]).toMatch(/revealed: 40\. Scores: published\./);
  });

  it('counts a score step somebody else finished first as done', async () => {
    const fake = season();
    // Somebody reveals the scores right before our reveal arrives.
    fake.before.set(1, () => {
      fake.scoresRevealed = true;
    });
    const { outcome, lines } = run(fake);
    await expect(outcome).resolves.toMatchObject({ complete: true });
    expect(fake.kinds()[0]).toBe('publishScores');
    expect(lines).toContain(
      'This step is done on chain: somebody else finished it a moment earlier.',
    );
  });

  it('skips steps that were done between the plan and the step', async () => {
    const fake = season();
    // While the scores are revealed, somebody reveals every record of Alice.
    fake.before.set(1, () => {
      const alice = fake.players[0];
      if (alice !== undefined) alice.revealed = 95n;
    });
    await run(fake).outcome;
    expect(fake.kinds()).toEqual(['revealScores', 'publishScores', 'bob 0+3']);
  });

  it('reads the progress again when a batch races with somebody else', async () => {
    const fake = season();
    // Right before our first batch of Alice, somebody reveals her first 10 records.
    fake.before.set(3, () => {
      const alice = fake.players[0];
      if (alice !== undefined) alice.revealed = 10n;
    });
    const { outcome } = run(fake);
    await expect(outcome).resolves.toMatchObject({ complete: true });
    expect(fake.kinds()).toEqual([
      'revealScores',
      'publishScores',
      'alice 10+30',
      'alice 40+40',
      'alice 80+15',
      'bob 0+3',
    ]);
  });

  it('fails on a transaction that reverts on chain, and a new run picks up from the chain', async () => {
    const fake = season();
    fake.revertOnChain.add(4);
    await expect(run(fake).outcome).rejects.toThrow(/reverted/);
    expect(fake.players[0]?.revealed).toBe(40n);

    const again = run(fake);
    await expect(again.outcome).resolves.toMatchObject({ complete: true, sent: 3 });
    expect(fake.kinds().slice(-3)).toEqual(['alice 40+40', 'alice 80+15', 'bob 0+3']);
  });

  it('passes on an error it cannot explain', async () => {
    const fake = season();
    const chain = fake.chain();
    const failing: RevealChain = {
      ...chain,
      send: () => Promise.reject(revert('SeasonNotOver')),
    };
    await expect(runReveal(failing, () => undefined, { maxSteps: undefined })).rejects.toThrow(
      'reverted',
    );
  });

  it('does nothing when the reveal is complete', async () => {
    const fake = season();
    await run(fake).outcome;
    const sentBefore = fake.sent.length;
    const { outcome, lines } = run(fake);
    await expect(outcome).resolves.toEqual({
      complete: true,
      stopped: false,
      sent: 0,
      remaining: 0,
    });
    expect(fake.sent).toHaveLength(sentBefore);
    expect(lines).toContain('Nothing is left to reveal.');
  });

  it('prints addresses, hashes, and counts, never a decrypted value', async () => {
    const fake = season();
    fake.prove.mockResolvedValueOnce({
      values: [123_456_789n, 987_654_321n],
      abiEncodedCleartexts: '0xc1ea',
      decryptionProof: '0x9f00',
    });
    const { outcome, lines } = run(fake);
    await outcome;
    const text = lines.join('\n');
    expect(text).not.toMatch(/123[,.]?456[,.]?789|987[,.]?654[,.]?321|0xc1ea|0x9f00/);
    expect(text).toContain(ALICE);
  });
});
