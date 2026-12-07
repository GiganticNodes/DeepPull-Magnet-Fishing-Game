import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { zeroHash } from 'viem';

import {
  BEGINNER_LUCK_CASTS,
  HOOKED_RESULT_FLAG,
  MIN_CAST_INTERVAL_SECONDS,
  TOOL_CLASSES,
  forClass,
} from '@deeppull/game-data';

import { DAY, deployGame, latestTime, namedWallets, skipBeginnerLuck } from '../helpers/game.ts';
import { anchorOf, castUntil, entryOf, POND_SHORE_CODE as CODE } from '../helpers/lakebed.ts';

/** The rope's minimum interval between casts, from the generated game data (ADR 0020). */
const ROPE_INTERVAL = forClass(MIN_CAST_INTERVAL_SECONDS, 1);

void describe('cast', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const publicClient = await viem.getPublicClient();
  const { alice, aliceKey, bob, bobKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;

  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });
  // The casts below hook or miss a planted cell: beginner luck would bypass the cell.
  await skipBeginnerLuck(game, player, bob.account.address);
  await game.write.travel([1, 1], { account: alice.account });
  await networkHelpers.time.increase(60);

  /**
   * Puts `code` into a Village Pond Shore cell of the player and casts there with the rope until
   * the magnet hooks it (misses are undone).
   */
  async function castAt(cell: number, code: number, hooked = true) {
    await game.write.setCellRoll([player, 1, cell, entryOf(1, 0, code).lowerBound]);
    await networkHelpers.time.increase(20);
    return castUntil({ connection, game, player, sender: aliceKey, cell, toolClass: 1 }, hooked);
  }

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const resultOf = async (handle: `0x${string}`): Promise<number> =>
    fhevm.helpers.decryptUint8({ euint8: handle, ...asPlayer });
  const outcomeOf = async (handle: `0x${string}`): Promise<bigint> =>
    fhevm.helpers.decryptUint64({ euint64: handle, ...asPlayer });
  const coins = async (): Promise<bigint> =>
    fhevm.helpers.decryptUint64({ euint64: await game.read.coinsOf([player]), ...asPlayer });
  const cargo = async (): Promise<{ grams: number; value: bigint }> => {
    const [grams, value] = await game.read.cargoOf([player, 1]);
    return {
      grams:
        grams === zeroHash ? 0 : await fhevm.helpers.decryptUint32({ euint32: grams, ...asPlayer }),
      value:
        value === zeroHash
          ? 0n
          : await fhevm.helpers.decryptUint64({ euint64: value, ...asPlayer }),
    };
  };
  const cellRoll = async (cell: number): Promise<number> =>
    fhevm.cleartextDb.readUint16({ euint16: await game.read.cellRollOf([player, 1, cell]) });

  void it('reports Empty and refills the cell', async function () {
    const { record } = await castAt(1, CODE.empty);
    assert.equal(await resultOf(record.result), 0 + HOOKED_RESULT_FLAG);
    assert.equal(await outcomeOf(record.outcome), 0n);
    assert.equal(record.lakeId, 1);
    assert.equal(record.cellIndex, 1);
    assert.equal(record.toolClass, 1);
    assert.equal(record.capacityGrams, 2_000);
    assert.equal(await game.read.cellStatus([player, 1, 1]), true);
  });

  void it('stores the roll it used in the record', async function () {
    const { record } = await castAt(2, CODE.empty);
    assert.equal(
      await fhevm.cleartextDb.readUint16({ euint16: record.roll }),
      entryOf(1, 0, CODE.empty).lowerBound,
    );
  });

  void it('reports Caught, loads the cargo, and discloses the outcome word to the player', async function () {
    const { record } = await castAt(3, CODE.bottleCaps);
    assert.equal(await resultOf(record.result), 1 + HOOKED_RESULT_FLAG);
    assert.equal(await outcomeOf(record.outcome), entryOf(1, 0, CODE.bottleCaps).word);
    assert.deepEqual(await cargo(), { grams: 50, value: 5n });
    assert.equal(await coins(), 50n);
  });

  void it('reports Hazard and takes the penalty from the coins', async function () {
    const { record } = await castAt(4, CODE.oldGrenade);
    assert.equal(await resultOf(record.result), 2 + HOOKED_RESULT_FLAG);
    assert.equal(await outcomeOf(record.outcome), entryOf(1, 0, CODE.oldGrenade).word);
    assert.equal(await coins(), 0n);
    assert.deepEqual(await cargo(), { grams: 50, value: 5n });
  });

  void it('reports Stuck with the strain levels Almost, Heavy, and Immovable', async function () {
    for (const [cell, code, expected] of [
      [5, CODE.charcoalIron, 4],
      [6, CODE.fencePanel, 5],
      [7, CODE.sewingMachine, 6],
    ] as const) {
      const { record } = await castAt(cell, code);
      assert.equal(await resultOf(record.result), expected + HOOKED_RESULT_FLAG, `code ${code}`);
      assert.equal(await outcomeOf(record.outcome), 0n);
      // A stuck item stays where it is.
      assert.equal(await cellRoll(cell), entryOf(1, 0, code).lowerBound);
    }
    assert.deepEqual(await cargo(), { grams: 50, value: 5n });
  });

  void it('reports Cargo Full and leaves the item in the cell', async function () {
    await game.write.setCargo([player, 1, 14_990, 100n]);
    const { record } = await castAt(8, CODE.bottleCaps);
    assert.equal(await resultOf(record.result), 3 + HOOKED_RESULT_FLAG);
    assert.equal(await outcomeOf(record.outcome), 0n);
    assert.deepEqual(await cargo(), { grams: 14_990, value: 100n });
    assert.equal(await cellRoll(8), entryOf(1, 0, CODE.bottleCaps).lowerBound);
    assert.equal(record.bombKit, false);
    assert.equal(record.sold, false);
    await game.write.setCargo([player, 1, 50, 5n]);
  });

  void it('pays the hazard as a bounty into the cargo value with the Bomb Disposal Kit', async function () {
    await game.write.setBombKit([player, true]);
    const { record } = await castAt(9, CODE.oldGrenade);
    assert.equal(await resultOf(record.result), 2 + HOOKED_RESULT_FLAG);
    assert.equal(await coins(), 0n);
    assert.deepEqual(await cargo(), { grams: 50, value: 55n });
    // The record keeps that the kit was owned: a sale of the record pays the bounty (ADR 0019).
    assert.equal(record.bombKit, true);
    await game.write.setBombKit([player, false]);
  });

  void it('counts the cast in the public counters', async function () {
    const profile = await game.read.getPlayer([player]);
    assert.equal(profile.casts, BEGINNER_LUCK_CASTS + 9);
    assert.equal(profile.castsPerLake[0], 9);
    assert.equal(profile.castsPerZone[0], 9);
  });

  void it('lets only the wallet decrypt the result and the outcome', async function () {
    const record = await game.read.getRecord([player, 2n]);
    for (const reader of [aliceKey, bob, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint8({ euint8: record.result, ...asReader }));
      await assert.rejects(fhevm.helpers.decryptUint64({ euint64: record.outcome, ...asReader }));
    }
  });

  void it('lets nobody decrypt a record roll or a cell roll, not even the player', async function () {
    const record = await game.read.getRecord([player, 2n]);
    const cellHandle = await game.read.cellRollOf([player, 1, 5]);
    for (const reader of [alice, aliceKey, bob]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint16({ euint16: record.roll, ...asReader }));
      await assert.rejects(fhevm.helpers.decryptUint16({ euint16: cellHandle, ...asReader }));
    }
  });

  void it('casts the same cell again as soon as the interval allows: no cell cooldown', async function () {
    await networkHelpers.time.increase(20);
    await game.write.cast([10, 1, anchorOf(10)], { account: alice.account });
    await viem.assertions.revertWithCustomError(
      game.write.cast([10, 1, anchorOf(10)], { account: alice.account }),
      game,
      'CastTooSoon',
    );
    // Once the rope's interval has passed, the same cell takes the next cast right after it.
    await networkHelpers.time.increase(ROPE_INTERVAL);
    await game.write.cast([10, 1, anchorOf(10)], { account: alice.account });
    await networkHelpers.time.increase(ROPE_INTERVAL);
    await game.write.cast([10, 1, anchorOf(10)], { account: alice.account });
    const abi: string[] = game.abi.map((entry) => ('name' in entry ? entry.name : ''));
    assert.ok(!abi.includes('CellCoolingDown'), 'the cooldown error is gone from the ABI');
    await networkHelpers.time.increase(20);
  });

  void it('leaves the object of the cell in place when the magnet meets a drifter', async function () {
    // A sewing machine (30 kg) lies in the cell: a drifting cast never moves it.
    const roll = entryOf(1, 0, CODE.sewingMachine).lowerBound;
    await game.write.setCellRoll([player, 1, 19, roll]);
    await networkHelpers.time.increase(20);
    const drift = await castUntil(
      { connection, game, player, sender: aliceKey, cell: 19, toolClass: 1 },
      false,
    );
    assert.equal(drift.hooked, false);
    assert.ok(drift.code < HOOKED_RESULT_FLAG);
    // Whatever drifted by (caught, stuck, or nothing), the sewing machine still lies there.
    assert.equal(await cellRoll(19), roll);
  });

  void it('replaces a hooked catch with the drifting roll it did not use', async function () {
    const roll = entryOf(1, 0, CODE.bottleCaps).lowerBound;
    await game.write.setCellRoll([player, 1, 20, roll]);
    await networkHelpers.time.increase(20);
    const hooked = await castUntil(
      { connection, game, player, sender: aliceKey, cell: 20, toolClass: 1 },
      true,
    );
    assert.equal(hooked.result, 1);
    assert.equal(await fhevm.cleartextDb.readUint16({ euint16: hooked.record.roll }), roll);
    // The cell holds a fresh roll (equal to the old one with a chance of 1 in 65,536).
    assert.notEqual(await cellRoll(20), roll);
  });

  void it('gives different results on repeated casts at one cell', async function () {
    // A sewing machine (30 kg) lies in the cell: every hooked cast with the 2 kg rope is
    // Immovable, so any other result proves the magnet met something else there.
    const roll = entryOf(1, 0, CODE.sewingMachine).lowerBound;
    await game.write.setCellRoll([player, 1, 21, roll]);
    const seen = new Set<number>();
    const hooks = new Set<boolean>();
    for (let cast = 0; cast < 24 && (seen.size < 2 || hooks.size < 2); cast += 1) {
      await networkHelpers.time.increase(ROPE_INTERVAL);
      await game.write.cast([21, 1, anchorOf(21)], { account: aliceKey.account });
      const recordId = (await game.read.recordCount([player])) - 1n;
      const record = await game.read.getRecord([player, recordId]);
      const code = await resultOf(record.result);
      seen.add(code);
      hooks.add(code >= HOOKED_RESULT_FLAG);
      if (code >= HOOKED_RESULT_FLAG) assert.equal(code, 6 + HOOKED_RESULT_FLAG);
    }
    assert.ok(seen.size >= 2, `results ${[...seen].join(', ')}`);
    assert.deepEqual([...hooks].sort(), [false, true]);
    // Only the hooked casts touch the sewing machine, and none of them can lift it.
    assert.equal(await cellRoll(21), roll);
    await game.write.setCargo([player, 1, 50, 5n]);
    await game.write.setCoins([player, 0n]);
  });

  void it('rejects a cell the cable does not reach, an unknown cell, and a tool that is not usable', async function () {
    await networkHelpers.time.increase(20);
    // From the middle of the west bank (0, 5) a level 1 cable reaches 3 cells: (4, 5) is too far.
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.cast([64, 1, 60], { account: alice.account }),
      game,
      'OutOfReach',
      [60, 64],
    );
    await viem.assertions.revertWithCustomError(
      game.write.cast([144, 1, anchorOf(144)], { account: alice.account }),
      game,
      'UnknownCell',
    );
    await viem.assertions.revertWithCustomError(
      game.write.cast([12, 2, anchorOf(12)], { account: alice.account }),
      game,
      'ToolNotOwned',
    );
    // An owned winch magnet needs its pickup, and the player drove the starter car.
    await game.write.setMagnetLevel([player, 2, 1]);
    await viem.assertions.revertWithCustomError(
      game.write.cast([12, 2, anchorOf(12)], { account: alice.account }),
      game,
      'ToolNeedsItsVehicle',
    );
  });

  void it('rejects a cast from Town and a cast while still traveling', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.cast([1, 1, anchorOf(1)], { account: bob.account }),
      game,
      'NotAtLake',
    );
    await game.write.travel([1, 1], { account: bob.account });
    await viem.assertions.revertWithCustomError(
      game.write.cast([1, 1, anchorOf(1)], { account: bob.account }),
      game,
      'NotArrived',
    );
  });

  void it('keeps private lakes apart: another player casts the same cell index at once', async function () {
    await networkHelpers.time.increase(60);
    await game.write.cast([1, 1, anchorOf(1)], { account: bob.account });
    assert.equal(await game.read.recordCount([bob.account.address]), 1n);
  });

  void it('shares Quarry Lake: two players cast one cell back to back', async function () {
    for (const wallet of [alice, bob]) {
      await game.write.travel([4, 1], { account: wallet.account });
    }
    await networkHelpers.time.increase(600);
    await game.write.cast([3, 1, anchorOf(3)], { account: alice.account });
    await game.write.cast([3, 1, anchorOf(3)], { account: bob.account });
    assert.equal(
      await game.read.cellStatus(['0x0000000000000000000000000000000000000000', 4, 3]),
      true,
    );
  });

  void it('does the same FHE work for all seven results, hooked or drifting, below half of the HCU limits', async function () {
    // Back to the private pond, with every storage slot of a cast already written once.
    await networkHelpers.time.increase(600);
    await game.write.travel([1, 1], { account: alice.account });
    await networkHelpers.time.increase(600);

    const measured: { name: string; gas: bigint; hcu: number; depth: number; events: number }[] =
      [];
    const measure = async (name: string, cell: number, code: number): Promise<void> => {
      const { hash } = await castAt(cell, code);
      const receipt = await publicClient.getTransactionReceipt({ hash });
      const hcu = await fhevm.computeTransactionHCU(hash);
      measured.push({
        name,
        gas: receipt.gasUsed,
        hcu: hcu.globalHCU,
        depth: hcu.maxHCUDepth,
        events: receipt.logs.length,
      });
    };

    await measure('Empty', 12, CODE.empty);
    await measure('Caught', 13, CODE.bottleCaps);
    await measure('Hazard', 14, CODE.oldGrenade);
    await measure('Almost', 15, CODE.charcoalIron);
    await measure('Heavy', 16, CODE.fencePanel);
    await measure('Immovable', 17, CODE.sewingMachine);
    await game.write.setCargo([player, 1, 14_990, 100n]);
    await measure('Cargo Full', 18, CODE.bottleCaps);
    await game.write.setCargo([player, 1, 50, 5n]);
    // A cast whose magnet meets a drifter instead of the planted object.
    {
      await game.write.setCellRoll([player, 1, 22, entryOf(1, 0, CODE.bottleCaps).lowerBound]);
      await networkHelpers.time.increase(20);
      const { hash } = await castUntil(
        { connection, game, player, sender: aliceKey, cell: 22, toolClass: 1 },
        false,
      );
      const receipt = await publicClient.getTransactionReceipt({ hash });
      const hcu = await fhevm.computeTransactionHCU(hash);
      measured.push({
        name: 'Drifter',
        gas: receipt.gasUsed,
        hcu: hcu.globalHCU,
        depth: hcu.maxHCUDepth,
        events: receipt.logs.length,
      });
    }

    const summary = measured
      .map((m) => `${m.name}: gas ${m.gas}, HCU ${m.hcu}, depth ${m.depth}, events ${m.events}`)
      .join(' | ');
    const first = measured[0];
    assert.ok(first);
    for (const m of measured) {
      // The same FHE operations in the same order: equal cost, equal depth, and equal number of
      // events (the coprocessor and the ACL emit one per operation and per grant).
      assert.equal(m.hcu, first.hcu, summary);
      assert.equal(m.depth, first.depth, summary);
      assert.equal(m.events, first.events, summary);
      // Gas is not compared here: the cleartext mock stores every plaintext, so its storage cost
      // depends on the values. Gas equality has to be checked on a network with real ciphertexts.
      assert.ok(m.gas < 16_777_216n, summary);
    }
    assert.ok(first.hcu < 10_000_000, `total HCU ${first.hcu}`);
    assert.ok(first.depth < 2_500_000, `HCU depth ${first.depth}`);
  });
});

void describe('cast reach from the shore cell cast from (ADR 0016)', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });
  await game.write.travel([1, 1], { account: aliceKey.account });
  await networkHelpers.time.increase(60);
  const asKey = { account: aliceKey.account };
  /** Cell (x, y) of the 12 by 12 grid. */
  const at = (x: number, y: number): number => y * 12 + x;
  const WEST_BANK = at(0, 5);
  const castFrom = async (cell: number, anchor: number) => {
    await networkHelpers.time.increase(20);
    return game.write.cast([cell, 1, anchor], asKey);
  };
  const castsSoFar = async (): Promise<bigint> => game.read.recordCount([player]);

  void it('reaches a Mid cell 3 cells out from the bank with the starting cable', async function () {
    const before = await castsSoFar();
    await castFrom(at(3, 5), WEST_BANK);
    await castFrom(at(2, 7), WEST_BANK);
    assert.equal(await castsSoFar(), before + 2n);
  });

  void it('refuses the far bank with the starting cable, although it is a Shore cell', async function () {
    await viem.assertions.revertWithCustomErrorWithArgs(
      castFrom(at(11, 5), WEST_BANK),
      game,
      'OutOfReach',
      [WEST_BANK, at(11, 5)],
    );
    // A diagonal just past the reach: 3 squared plus 1 squared is more than 3 squared.
    await viem.assertions.revertWithCustomErrorWithArgs(
      castFrom(at(3, 6), WEST_BANK),
      game,
      'OutOfReach',
      [WEST_BANK, at(3, 6)],
    );
    // Walking to the far bank is how a player gets there: naming it is the same thing.
    const before = await castsSoFar();
    await castFrom(at(11, 5), at(11, 5));
    assert.equal(await castsSoFar(), before + 1n);
  });

  void it('refuses an anchor that is not a shore cell, so nobody casts from the middle', async function () {
    for (const anchor of [at(1, 5), at(5, 5), 144, 65_535]) {
      await viem.assertions.revertWithCustomErrorWithArgs(
        castFrom(at(5, 5), anchor),
        game,
        'NotAShoreCell',
        [anchor],
      );
    }
  });

  void it('reaches the deep middle with cable level 2 and every cell from any bank with level 3', async function () {
    await viem.assertions.revertWithCustomErrorWithArgs(
      castFrom(at(5, 5), WEST_BANK),
      game,
      'OutOfReach',
      [WEST_BANK, at(5, 5)],
    );
    await game.write.setCableLevel([player, 2]);
    await castFrom(at(5, 5), WEST_BANK);
    await viem.assertions.revertWithCustomErrorWithArgs(
      castFrom(at(6, 5), WEST_BANK),
      game,
      'OutOfReach',
      [WEST_BANK, at(6, 5)],
    );
    await game.write.setCableLevel([player, 3]);
    // The farthest pair: corner to corner, about 15.6 cells.
    await castFrom(at(11, 11), at(0, 0));
    await castFrom(at(0, 11), at(11, 0));
  });

  void it('checks the reach after the cell and before the interval', async function () {
    await game.write.setCableLevel([player, 1]);
    await networkHelpers.time.increase(20);
    await game.write.cast([at(1, 5), 1, WEST_BANK], asKey);
    // Too soon and out of reach: the reach is reported, as the contract checks it first.
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.cast([at(11, 5), 1, WEST_BANK], asKey),
      game,
      'OutOfReach',
      [WEST_BANK, at(11, 5)],
    );
    await viem.assertions.revertWithCustomError(
      game.write.cast([at(1, 5), 1, WEST_BANK], asKey),
      game,
      'CastTooSoon',
    );
  });
});

/**
 * The minimum interval between two casts of a player (PRD 8.4 check 5, ADR 0020) is a public rule
 * checked on chain. It runs from the block time of the last cast and comes from the generated
 * catalog, the same value for every tool class.
 */
void describe('minimum interval between casts (ADR 0020)', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });
  const asKey = { account: aliceKey.account };
  // City River takes every tool class.
  const RIVER = 3;

  void it('refuses a cast before the interval of every tool class and takes it exactly at the end', async function () {
    for (const toolClass of TOOL_CLASSES) {
      const interval = BigInt(forClass(MIN_CAST_INTERVAL_SECONDS, toolClass));
      await game.write.setMagnetLevel([player, toolClass, 1]);
      await game.write.setPosition([player, RIVER, toolClass]);
      await networkHelpers.time.increase(60);
      await game.write.cast([1, toolClass, anchorOf(1)], asKey);
      const readyAt = (await latestTime(connection)) + interval;

      await viem.assertions.revertWithCustomErrorWithArgs(
        game.write.cast([1, toolClass, anchorOf(1)], asKey),
        game,
        'CastTooSoon',
        [readyAt],
      );
      await networkHelpers.time.setNextBlockTimestamp(readyAt - 1n);
      await viem.assertions.revertWithCustomErrorWithArgs(
        game.write.cast([1, toolClass, anchorOf(1)], asKey),
        game,
        'CastTooSoon',
        [readyAt],
      );
      const before = await game.read.recordCount([player]);
      await networkHelpers.time.setNextBlockTimestamp(readyAt);
      await game.write.cast([1, toolClass, anchorOf(1)], asKey);
      assert.equal(await game.read.recordCount([player]), before + 1n);
      assert.equal(await latestTime(connection), readyAt);
    }
  });
});
