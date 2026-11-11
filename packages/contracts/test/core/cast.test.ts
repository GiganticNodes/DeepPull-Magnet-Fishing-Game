import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getLakeZoneTable, type LakeId, type ZoneId } from '@deeppull/game-data';
import { network } from 'hardhat';
import { zeroHash } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';

/** Catalog codes used below, all present in Village Pond Shore. The rope level 1 lifts 2 kg. */
const CODE = {
  empty: 0,
  bottleCaps: 1, // 0.05 kg, Junk, sells for 2
  fencePanel: 6, // 8 kg: Heavy for a 2 kg magnet
  charcoalIron: 27, // 3.5 kg: Almost for a 2 kg magnet
  sewingMachine: 31, // 30 kg: Immovable for a 2 kg magnet
  oldGrenade: 58, // 0.6 kg hazard, penalty 15
} as const;

function entryOf(lakeId: LakeId, zone: ZoneId, code: number) {
  const entry = getLakeZoneTable(lakeId, zone).entries.find((candidate) => candidate.code === code);
  assert.ok(entry, `code ${code} is not in lake ${lakeId} zone ${zone}`);
  return entry;
}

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
  await game.write.travel([1, 1], { account: alice.account });
  await networkHelpers.time.increase(60);

  /** Puts `code` into a Village Pond Shore cell of the player and casts there with the rope. */
  async function castAt(cell: number, code: number) {
    await game.write.setCellRoll([player, 1, cell, entryOf(1, 0, code).lowerBound]);
    await networkHelpers.time.increase(20);
    const hash = await game.write.cast([cell, 1], { account: aliceKey.account });
    const recordId = (await game.read.recordCount([player])) - 1n;
    return { hash, recordId, record: await game.read.getRecord([player, recordId]) };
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
    assert.equal(await resultOf(record.result), 0);
    assert.equal(await outcomeOf(record.outcome), 0n);
    assert.equal(record.lakeId, 1);
    assert.equal(record.cellIndex, 1);
    assert.equal(record.toolClass, 1);
    assert.equal(record.capacityGrams, 2_000);
    const [generated, lastCastAt] = await game.read.cellStatus([player, 1, 1]);
    assert.equal(generated, true);
    assert.equal(lastCastAt, await latestTime(connection));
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
    assert.equal(await resultOf(record.result), 1);
    assert.equal(await outcomeOf(record.outcome), entryOf(1, 0, CODE.bottleCaps).word);
    assert.deepEqual(await cargo(), { grams: 50, value: 2n });
    assert.equal(await coins(), 50n);
  });

  void it('reports Hazard and takes the penalty from the coins', async function () {
    const { record } = await castAt(4, CODE.oldGrenade);
    assert.equal(await resultOf(record.result), 2);
    assert.equal(await outcomeOf(record.outcome), entryOf(1, 0, CODE.oldGrenade).word);
    assert.equal(await coins(), 35n);
    assert.deepEqual(await cargo(), { grams: 50, value: 2n });
  });

  void it('reports Stuck with the strain levels Almost, Heavy, and Immovable', async function () {
    for (const [cell, code, expected] of [
      [5, CODE.charcoalIron, 4],
      [6, CODE.fencePanel, 5],
      [7, CODE.sewingMachine, 6],
    ] as const) {
      const { record } = await castAt(cell, code);
      assert.equal(await resultOf(record.result), expected, `code ${code}`);
      assert.equal(await outcomeOf(record.outcome), 0n);
      // A stuck item stays where it is.
      assert.equal(await cellRoll(cell), entryOf(1, 0, code).lowerBound);
    }
    assert.deepEqual(await cargo(), { grams: 50, value: 2n });
  });

  void it('reports Cargo Full and leaves the item in the cell', async function () {
    await game.write.setCargo([player, 1, 14_990, 100n]);
    const { record } = await castAt(8, CODE.bottleCaps);
    assert.equal(await resultOf(record.result), 3);
    assert.equal(await outcomeOf(record.outcome), 0n);
    assert.deepEqual(await cargo(), { grams: 14_990, value: 100n });
    assert.equal(await cellRoll(8), entryOf(1, 0, CODE.bottleCaps).lowerBound);
    await game.write.setCargo([player, 1, 50, 2n]);
  });

  void it('pays the hazard as a bounty into the cargo value with the Bomb Disposal Kit', async function () {
    await game.write.setBombKit([player, true]);
    const { record } = await castAt(9, CODE.oldGrenade);
    assert.equal(await resultOf(record.result), 2);
    assert.equal(await coins(), 35n);
    assert.deepEqual(await cargo(), { grams: 50, value: 17n });
    await game.write.setBombKit([player, false]);
  });

  void it('counts the cast in the public counters', async function () {
    const profile = await game.read.getPlayer([player]);
    assert.equal(profile.casts, 9);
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

  void it('rejects a cell that is cooling down and a second cast inside the minimum interval', async function () {
    await networkHelpers.time.increase(20);
    await viem.assertions.revertWithCustomError(
      game.write.cast([1, 1], { account: alice.account }),
      game,
      'CellCoolingDown',
    );
    await game.write.cast([10, 1], { account: alice.account });
    await viem.assertions.revertWithCustomError(
      game.write.cast([11, 1], { account: alice.account }),
      game,
      'CastTooSoon',
    );
    await networkHelpers.time.increase(20);
  });

  void it('allows the cell again after 15 minutes', async function () {
    await networkHelpers.time.increase(900);
    await game.write.cast([1, 1], { account: alice.account });
  });

  void it('rejects a cell the cable does not reach, an unknown cell, and a tool that is not usable', async function () {
    await networkHelpers.time.increase(20);
    // Cell (2, 2) lies in the Mid zone, which needs cable level 2.
    await viem.assertions.revertWithCustomError(
      game.write.cast([26, 1], { account: alice.account }),
      game,
      'CableTooShort',
    );
    await viem.assertions.revertWithCustomError(
      game.write.cast([144, 1], { account: alice.account }),
      game,
      'UnknownCell',
    );
    await viem.assertions.revertWithCustomError(
      game.write.cast([12, 2], { account: alice.account }),
      game,
      'ToolNotOwned',
    );
    // An owned winch magnet needs its pickup, and the player drove the starter car.
    await game.write.setMagnetLevel([player, 2, 1]);
    await viem.assertions.revertWithCustomError(
      game.write.cast([12, 2], { account: alice.account }),
      game,
      'ToolNeedsItsVehicle',
    );
  });

  void it('rejects a cast from Town and a cast while still traveling', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.cast([1, 1], { account: bob.account }),
      game,
      'NotAtLake',
    );
    await game.write.travel([1, 1], { account: bob.account });
    await viem.assertions.revertWithCustomError(
      game.write.cast([1, 1], { account: bob.account }),
      game,
      'NotArrived',
    );
  });

  void it('keeps private lakes apart: another player casts the same cell index at once', async function () {
    await networkHelpers.time.increase(60);
    await game.write.cast([1, 1], { account: bob.account });
    assert.equal(await game.read.recordCount([bob.account.address]), 1n);
  });

  void it('shares Quarry Lake: a cell cools down for every player', async function () {
    for (const wallet of [alice, bob]) {
      await game.write.grantPermit([wallet.account.address, 4]);
      await game.write.travel([4, 1], { account: wallet.account });
    }
    await networkHelpers.time.increase(600);
    await game.write.cast([3, 1], { account: alice.account });
    await viem.assertions.revertWithCustomError(
      game.write.cast([3, 1], { account: bob.account }),
      game,
      'CellCoolingDown',
    );
    await game.write.cast([4, 1], { account: bob.account });
  });

  void it('does the same FHE work for all seven results, below half of the HCU limits', async function () {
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
