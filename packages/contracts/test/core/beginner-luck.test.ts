import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BEGINNER_LUCK_CASTS,
  CAST_RESULT,
  HOOKED_RESULT_FLAG,
  getBeginnerTable,
  lightLimitGrams,
  unpackOutcomeWord,
} from '@deeppull/game-data';
import { network } from 'hardhat';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';
import { anchorOf } from '../helpers/lakebed.ts';

/**
 * Beginner luck (ADR 0017): the first 15 casts of a wallet read the lake's beginner table. They
 * are never Empty, never stuck, never a hazard, never hooked, and they leave the cell alone.
 */
void describe('beginner luck', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const publicClient = await viem.getPublicClient();
  const { alice, aliceKey, bob, bobKey, carol, spareKey, stranger } =
    await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;

  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });
  await game.write.travel([1, 1], { account: alice.account });
  await game.write.travel([1, 1], { account: bob.account });
  await networkHelpers.time.increase(60);

  const beginnerWords = new Set(getBeginnerTable(1).entries.map((entry) => entry.word));
  const asPlayer = { contractAddress: game.address, userAddress: player };
  const resultOf = async (handle: `0x${string}`, of = player): Promise<number> =>
    fhevm.helpers.decryptUint8({ euint8: handle, contractAddress: game.address, userAddress: of });
  const outcomeOf = async (handle: `0x${string}`): Promise<bigint> =>
    fhevm.helpers.decryptUint64({ euint64: handle, ...asPlayer });
  const lastRecord = async (of = player) =>
    game.read.getRecord([of, (await game.read.recordCount([of])) - 1n]);

  /** Shore cells of the private pond, one per beginner cast. */
  const cellOf = (cast: number): number => cast;

  interface Measured {
    readonly hcu: number;
    readonly depth: number;
    readonly gas: bigint;
    readonly result: number;
  }
  const measured: Measured[] = [];

  void it('casts the first 15 times from the beginner table: never Empty, stuck, hazard, or hooked', async function () {
    for (let cast = 0; cast < BEGINNER_LUCK_CASTS; cast += 1) {
      // Fill the cargo before two casts so both lifted results appear.
      if (cast === 5 || cast === 11) await game.write.setCargo([player, 1, 14_990, 10n]);
      if (cast === 6 || cast === 12) await game.write.setCargo([player, 1, 0, 0n]);
      await networkHelpers.time.increase(20);
      const cell = cellOf(cast);
      // The session key and the wallet both count: the counter belongs to the wallet.
      const sender = cast % 2 === 0 ? aliceKey : alice;
      const hash = await game.write.cast([cell, 1, anchorOf(cell)], { account: sender.account });

      const record = await lastRecord();
      assert.equal(record.beginnerLuck, true, `cast ${cast}`);
      const result = await resultOf(record.result);
      assert.ok(result < HOOKED_RESULT_FLAG, `cast ${cast} must not carry the hooked flag`);
      assert.ok(
        result === CAST_RESULT.caught || result === CAST_RESULT.cargoFull,
        `cast ${cast} gave result ${result}`,
      );
      const outcome = await outcomeOf(record.outcome);
      if (result === CAST_RESULT.caught) {
        assert.ok(beginnerWords.has(outcome), `cast ${cast} caught a word outside the table`);
        assert.ok(unpackOutcomeWord(outcome).grams <= lightLimitGrams(1));
      } else {
        assert.equal(outcome, 0n);
      }
      // The cell keeps its secret: it is neither read nor written.
      assert.equal(await game.read.cellStatus([player, 1, cell]), false, `cell ${cell}`);

      const receipt = await publicClient.getTransactionReceipt({ hash });
      const hcu = await fhevm.computeTransactionHCU(hash);
      measured.push({ hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, gas: receipt.gasUsed, result });
    }
    const profile = await game.read.getPlayer([player]);
    assert.equal(profile.casts, BEGINNER_LUCK_CASTS);
    assert.equal(profile.castsPerZone[0], BEGINNER_LUCK_CASTS);
  });

  void it('does the same FHE work for a catch and a full cargo', function () {
    // The very first cast of a wallet starts its cargo from an empty handle, which costs one
    // trivial encryption more. That is public state (no cast yet), so the comparison starts after it.
    const [opening, ...rest] = measured;
    assert.ok(opening);
    assert.ok(opening.hcu > (rest[0]?.hcu ?? 0));
    const results = new Set(rest.map((m) => m.result));
    assert.ok(results.has(CAST_RESULT.cargoFull), 'a full cargo was measured');
    assert.ok(results.has(CAST_RESULT.caught), 'a catch was measured');
    const [first] = rest;
    assert.ok(first);
    for (const m of rest) {
      assert.equal(m.hcu, first.hcu);
      assert.equal(m.depth, first.depth);
    }
    // Gas differs only by storage that turns from zero to non zero, never by the result.
    const byResult = (result: number): bigint[] =>
      rest.filter((m) => m.result === result).map((m) => m.gas);
    console.log(
      `beginner cast: HCU ${first.hcu}, depth ${first.depth}, gas caught ${byResult(CAST_RESULT.caught).join(' ')}, cargo full ${byResult(CAST_RESULT.cargoFull).join(' ')}`,
    );
  });

  void it('lets only the wallet decrypt the result and the outcome of a beginner record', async function () {
    const record = await game.read.getRecord([player, 0n]);
    assert.equal(record.beginnerLuck, true);
    await resultOf(record.result);
    for (const reader of [aliceKey, bob, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint8({ euint8: record.result, ...asReader }));
      await assert.rejects(fhevm.helpers.decryptUint64({ euint64: record.outcome, ...asReader }));
    }
  });

  void it('lets nobody decrypt the roll of a beginner record, not even the player', async function () {
    const record = await game.read.getRecord([player, 0n]);
    for (const reader of [alice, aliceKey, bob]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint16({ euint16: record.roll, ...asReader }));
    }
  });

  void it('casts the 16th time on the cell, with the coin and the normal tables', async function () {
    await networkHelpers.time.increase(20);
    await game.write.cast([20, 1, anchorOf(20)], { account: aliceKey.account });
    const record = await lastRecord();
    assert.equal(record.beginnerLuck, false);
    assert.equal(await game.read.cellStatus([player, 1, 20]), true);
    assert.equal((await game.read.getPlayer([player])).casts, BEGINNER_LUCK_CASTS + 1);
  });

  void it('keeps the luck of every wallet apart', async function () {
    await game.write.cast([3, 1, anchorOf(3)], { account: bobKey.account });
    const record = await lastRecord(bob.account.address);
    assert.equal(record.beginnerLuck, true);
    assert.equal((await game.read.getPlayer([bob.account.address])).casts, 1);
  });

  void it('exploit: a new session key does not bring the luck back', async function () {
    await game.write.setSession([spareKey.account.address, (await latestTime(connection)) + DAY], {
      account: alice.account,
    });
    await networkHelpers.time.increase(20);
    await game.write.cast([21, 1, anchorOf(21)], { account: spareKey.account });
    assert.equal((await lastRecord()).beginnerLuck, false);
  });

  void it('exploit: registering the wallet again is refused, so the counter never resets', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.register([carol.account.address, expiry], { account: alice.account }),
      game,
      'AlreadyRegistered',
    );
    assert.equal((await game.read.getPlayer([player])).casts, BEGINNER_LUCK_CASTS + 2);
  });

  void it('exploit: a session key cannot register as a player of its own', async function () {
    // The key of a wallet is refused as a new wallet, so it cannot start a lucky counter.
    await viem.assertions.revertWithCustomError(
      game.write.register([carol.account.address, expiry], { account: spareKey.account }),
      game,
      'InvalidSessionKey',
    );
  });
});
