import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HOOKED_RESULT_FLAG, getBeginnerTable } from '@deeppull/game-data';
import { network } from 'hardhat';
import { encodeAbiParameters } from 'viem';

import {
  DAY,
  deployGame,
  latestTime,
  namedWallets,
  publicProof,
  skipBeginnerLuck,
} from '../helpers/game.ts';
import {
  anchorOf,
  castUntil,
  entryOf,
  POND_SHORE_CODE as CODE,
  wordOfCode,
} from '../helpers/lakebed.ts';

const TIN_COIN_BOX = 49;
/** The rope at level 1 lifts 2 kg. */
const ROPE_CAPACITY = 2_000;

/** Cast results, as the contract numbers them. */
const RESULT = {
  empty: 0,
  caught: 1,
  hazard: 2,
  cargoFull: 3,
  almost: 4,
  heavy: 5,
  immovable: 6,
} as const;

void describe('season reveal and verification', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, bob, bobKey, carol, spareKey, stranger } =
    await namedWallets(connection);
  const { game } = await deployGame(connection, { lengthSeconds: 10n * DAY });
  const player = alice.account.address;
  const rival = bob.account.address;

  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });
  await game.write.register([spareKey.account.address, expiry], { account: carol.account });
  // Alice and Bob cast at planted cells; Carol keeps her beginner luck (ADR 0017).
  await skipBeginnerLuck(game, player, rival);
  const newcomer = carol.account.address;

  /** The handles the proof of a revealed record covers, in the order the contract uses. */
  const recordHandles = async (of: `0x${string}`, recordId: bigint) => {
    const record = await game.read.getRecord([of, recordId]);
    return [
      record.roll,
      record.result,
      record.outcome,
      ...(record.opened ? [record.contentCode] : []),
    ];
  };
  const verify = async (of: `0x${string}`, recordId: bigint) => {
    const { cleartexts, proof } = await publicProof(connection, await recordHandles(of, recordId));
    return game.write.verifyRecord([of, recordId, cleartexts, proof], {
      account: stranger.account,
    });
  };
  const rollOf = (code: number): number => entryOf(1, 0, code).lowerBound;
  const earningsHandles = async () => [
    await game.read.lifetimeEarningsOf([player]),
    await game.read.lifetimeEarningsOf([rival]),
  ];

  void it('plays a season: eight casts of every kind, an opened container, two sales', async function () {
    await game.write.travel([1, 1], { account: aliceKey.account });
    await networkHelpers.time.increase(60);
    const castAt = async (cell: number, code: number): Promise<void> => {
      await game.write.setCellRoll([player, 1, cell, rollOf(code)]);
      await networkHelpers.time.increase(20);
      await castUntil({ connection, game, player, sender: aliceKey, cell, toolClass: 1 }, true);
    };
    await castAt(0, CODE.empty);
    await castAt(1, CODE.bottleCaps);
    await castAt(2, CODE.oldGrenade);
    await castAt(3, CODE.charcoalIron);
    await castAt(4, CODE.fencePanel);
    await castAt(5, CODE.sewingMachine);
    await castAt(6, TIN_COIN_BOX);
    await game.write.openContainer([6n], { account: aliceKey.account });
    await game.write.setCargo([player, 1, 14_990, 100n]);
    await castAt(7, CODE.bottleCaps);
    assert.equal(await game.read.recordCount([player]), 8n);

    await game.write.travel([0, 1], { account: aliceKey.account });
    await networkHelpers.time.increase(60);
    await game.write.setCargo([player, 1, 100, 250n]);
    await game.write.sellCargo([1], { account: aliceKey.account });
    await game.write.setCargo([rival, 1, 100, 400n]);
    await game.write.sellCargo([1], { account: bobKey.account });

    // Two beginner casts of a new player, from the beginner table of the pond.
    await game.write.travel([1, 1], { account: spareKey.account });
    await networkHelpers.time.increase(60);
    for (const cell of [0, 1]) {
      await networkHelpers.time.increase(20);
      await game.write.cast([cell, 1, anchorOf(cell)], { account: spareKey.account });
    }
    assert.equal((await game.read.getRecord([newcomer, 1n])).beginnerLuck, true);
  });

  void it('keeps every reveal closed while the season runs', async function () {
    await viem.assertions.revertWithCustomError(game.write.revealScores(), game, 'SeasonNotOver');
    await viem.assertions.revertWithCustomError(
      game.write.revealRecords([player, 0n, 8]),
      game,
      'SeasonNotOver',
    );
    await viem.assertions.revertWithCustomError(
      game.write.publishScores(['0x', '0x']),
      game,
      'ScoresNotRevealed',
    );
    await viem.assertions.revertWithCustomError(
      game.write.verifyRecord([player, 0n, '0x', '0x']),
      game,
      'RecordNotRevealed',
    );
    // No proof exists for a roll or for the earnings before their reveal.
    await assert.rejects(publicProof(connection, await recordHandles(player, 1n)));
    await assert.rejects(publicProof(connection, await earningsHandles()));
    assert.deepEqual(await game.read.revealState(), [false, false]);
  });

  void it('reveals the scores once, for anyone, paused or not', async function () {
    await networkHelpers.time.increase(Number(11n * DAY));
    await game.write.pause({ account: owner.account });
    await viem.assertions.emit(
      game.write.revealScores({ account: stranger.account }),
      game,
      'ScoresRevealed',
    );
    await viem.assertions.revertWithCustomError(
      game.write.revealScores(),
      game,
      'ScoresAlreadyRevealed',
    );
    assert.deepEqual(await game.read.revealState(), [true, false]);
  });

  void it('publishes the proven earnings once and rejects a forged score', async function () {
    // Carol never sold: she has no earnings handle and no entry in the proof.
    const { cleartexts, proof } = await publicProof(connection, await earningsHandles());
    const forged = encodeAbiParameters([{ type: 'uint64' }, { type: 'uint64' }], [250n, 4_000n]);
    await assert.rejects(game.write.publishScores([forged, proof]));
    assert.deepEqual(await game.read.revealState(), [true, false]);

    await viem.assertions.emit(
      game.write.publishScores([cleartexts, proof], { account: stranger.account }),
      game,
      'ScoresPublished',
    );
    assert.equal(await game.read.finalEarningsOf([player]), 250n);
    assert.equal(await game.read.finalEarningsOf([rival]), 400n);
    assert.equal(await game.read.finalEarningsOf([carol.account.address]), 0n);
    assert.deepEqual(await game.read.revealState(), [true, true]);
    await viem.assertions.revertWithCustomError(
      game.write.publishScores([cleartexts, proof]),
      game,
      'ScoresAlreadyPublished',
    );
  });

  void it('reveals the records of a player in order, in batches of at most 40', async function () {
    const reveal = (fromRecord: bigint, count: number) =>
      game.write.revealRecords([player, fromRecord, count], { account: stranger.account });
    await viem.assertions.revertWithCustomError(reveal(0n, 0), game, 'InvalidRevealBatch');
    await viem.assertions.revertWithCustomError(reveal(0n, 41), game, 'InvalidRevealBatch');
    await viem.assertions.revertWithCustomError(reveal(2n, 3), game, 'RevealOutOfOrder');

    await viem.assertions.emitWithArgs(reveal(0n, 3), game, 'RecordsRevealed', [
      alice.account.address,
      0n,
      3,
    ]);
    assert.equal(await game.read.recordsRevealedOf([player]), 3n);
    await viem.assertions.revertWithCustomError(
      game.write.verifyRecord([player, 3n, '0x', '0x']),
      game,
      'RecordNotRevealed',
    );
    await assert.rejects(publicProof(connection, await recordHandles(player, 3n)));

    // The batch ends with the last record.
    await viem.assertions.emitWithArgs(reveal(3n, 40), game, 'RecordsRevealed', [
      alice.account.address,
      3n,
      5,
    ]);
    assert.equal(await game.read.recordsRevealedOf([player]), 8n);
    await viem.assertions.revertWithCustomError(reveal(8n, 1), game, 'NothingToReveal');
  });

  void it('finds every real cast consistent with the published table', async function () {
    for (let recordId = 0n; recordId < 8n; recordId += 1n) {
      await viem.assertions.emitWithArgs(verify(player, recordId), game, 'RecordVerified', [
        alice.account.address,
        recordId,
        true,
      ]);
    }
  });

  void it('finds the beginner casts consistent with the beginner table', async function () {
    await game.write.revealRecords([newcomer, 0n, 40], { account: stranger.account });
    for (const recordId of [0n, 1n]) {
      await viem.assertions.emitWithArgs(verify(newcomer, recordId), game, 'RecordVerified', [
        carol.account.address,
        recordId,
        true,
      ]);
    }
  });

  void it('rejects a proof with a forged cleartext', async function () {
    const { proof } = await publicProof(connection, await recordHandles(player, 0n));
    // Record 0 was an empty cell. The forged cleartexts claim caught Bottle Caps.
    const forged = encodeAbiParameters(
      [{ type: 'uint16' }, { type: 'uint8' }, { type: 'uint64' }],
      [rollOf(CODE.bottleCaps), RESULT.caught, wordOfCode(CODE.bottleCaps)],
    );
    await assert.rejects(game.write.verifyRecord([player, 0n, forged, proof]));
  });

  void it('tells a record that contradicts the table from one that does not', async function () {
    const caps = wordOfCode(CODE.bottleCaps);
    const box = wordOfCode(TIN_COIN_BOX);
    // Roll 0 of the pond's beginner table is an item the rope lifts; of the Shore table, Empty.
    const lucky = getBeginnerTable(1).entries[0]?.word ?? 0n;
    const cases: {
      name: string;
      roll: number;
      result: number;
      word: bigint;
      content?: number;
      beginnerLuck?: boolean;
      consistent: boolean;
    }[] = [
      {
        name: 'a beginner catch from the beginner table',
        roll: 0,
        result: RESULT.caught,
        word: lucky,
        beginnerLuck: true,
        consistent: true,
      },
      {
        name: 'a beginner catch that claims the hooked flag',
        roll: 0,
        result: RESULT.caught + HOOKED_RESULT_FLAG,
        word: lucky,
        beginnerLuck: true,
        consistent: false,
      },
      {
        name: 'a beginner word claimed by an ordinary cast',
        roll: 0,
        result: RESULT.caught,
        word: lucky,
        consistent: false,
      },
      {
        name: 'Cargo Full for an item that fits',
        roll: rollOf(CODE.bottleCaps),
        result: RESULT.cargoFull,
        word: 0n,
        consistent: true,
      },
      {
        name: 'a hooked catch',
        roll: rollOf(CODE.bottleCaps),
        result: RESULT.caught + HOOKED_RESULT_FLAG,
        word: caps,
        consistent: true,
      },
      {
        name: 'a hooked strain that the table allows',
        roll: rollOf(CODE.sewingMachine),
        result: RESULT.immovable + HOOKED_RESULT_FLAG,
        word: 0n,
        consistent: true,
      },
      {
        name: 'a result code between the results and the hooked ones',
        roll: rollOf(CODE.empty),
        result: 7,
        word: 0n,
        consistent: false,
      },
      {
        name: 'a result code past the hooked ones',
        roll: rollOf(CODE.empty),
        result: HOOKED_RESULT_FLAG + 7,
        word: 0n,
        consistent: false,
      },
      {
        name: 'a possible content',
        roll: rollOf(TIN_COIN_BOX),
        result: RESULT.caught,
        word: box,
        content: 101,
        consistent: true,
      },
      {
        name: 'a catch from an empty cell',
        roll: rollOf(CODE.empty),
        result: RESULT.caught,
        word: caps,
        consistent: false,
      },
      {
        name: 'the word of another item',
        roll: rollOf(CODE.bottleCaps),
        result: RESULT.caught,
        word: wordOfCode(CODE.fencePanel),
        consistent: false,
      },
      {
        name: 'a missing outcome for a catch',
        roll: rollOf(CODE.bottleCaps),
        result: RESULT.caught,
        word: 0n,
        consistent: false,
      },
      {
        name: 'the wrong strain',
        roll: rollOf(CODE.sewingMachine),
        result: RESULT.heavy,
        word: 0n,
        consistent: false,
      },
      {
        name: 'a catch of something too heavy',
        roll: rollOf(CODE.fencePanel),
        result: RESULT.caught,
        word: wordOfCode(CODE.fencePanel),
        consistent: false,
      },
      {
        name: 'a hazard reported as a catch',
        roll: rollOf(CODE.oldGrenade),
        result: RESULT.caught,
        word: wordOfCode(CODE.oldGrenade),
        consistent: false,
      },
      {
        name: 'a content the container cannot hold',
        roll: rollOf(TIN_COIN_BOX),
        result: RESULT.caught,
        word: box,
        content: 121,
        consistent: false,
      },
      {
        name: 'a content for something that is no container',
        roll: rollOf(CODE.bottleCaps),
        result: RESULT.caught,
        word: caps,
        content: 105,
        consistent: false,
      },
      {
        name: 'a content code outside the range',
        roll: rollOf(TIN_COIN_BOX),
        result: RESULT.caught,
        word: box,
        content: 200,
        consistent: false,
      },
    ];
    for (const record of cases) {
      await game.write.pushFullRecord([
        rival,
        0,
        ROPE_CAPACITY,
        record.roll,
        record.result,
        record.word,
        record.content ?? 0,
      ]);
      if (record.beginnerLuck === true) {
        const recordId = (await game.read.recordCount([rival])) - 1n;
        await game.write.setRecordBeginnerLuck([rival, recordId, true]);
      }
    }
    await game.write.revealRecords([rival, 0n, 40]);
    for (const [recordId, record] of cases.entries()) {
      await viem.assertions.emitWithArgs(verify(rival, BigInt(recordId)), game, 'RecordVerified', [
        bob.account.address,
        BigInt(recordId),
        record.consistent,
      ]);
    }
  });
});

void describe('season reveal without a sale', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection, { lengthSeconds: DAY });
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + DAY], {
    account: alice.account,
  });

  void it('publishes zero for everybody without a proof', async function () {
    await networkHelpers.time.increase(Number(2n * DAY));
    await game.write.revealScores();
    await viem.assertions.emit(game.write.publishScores(['0x', '0x']), game, 'ScoresPublished');
    assert.equal(await game.read.finalEarningsOf([alice.account.address]), 0n);
    assert.deepEqual(await game.read.revealState(), [true, true]);
  });
});
