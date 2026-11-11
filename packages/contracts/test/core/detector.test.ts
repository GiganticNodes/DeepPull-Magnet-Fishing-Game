import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cellZone, detectorSku, getLakeZoneTable, type LakeId } from '@deeppull/game-data';
import { network } from 'hardhat';
import { zeroAddress } from 'viem';

import { DAY, deployGame, latestTime, namedWallets, purchase } from '../helpers/game.ts';

/** The signal the detector must report for a roll at a cell: 0 nothing, 1 metal, 2 valuable. */
function signalOf(lakeId: LakeId, cellIndex: number, roll: number): number {
  const { tMetal, tValuable } = getLakeZoneTable(lakeId, cellZone(cellIndex));
  if (roll >= tValuable) return 2;
  return roll >= tMetal ? 1 : 0;
}

/** Rolls on both sides of the two thresholds of a cell, and at both ends of the roll range. */
function boundaryRolls(lakeId: LakeId, cellIndex: number): number[] {
  const { tMetal, tValuable } = getLakeZoneTable(lakeId, cellZone(cellIndex));
  return [0, tMetal - 1, tMetal, tValuable - 1, tValuable, 65_535];
}

void describe('metal detector', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, bob, bobKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;

  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });
  await game.write.setCoins([player, 100_000n]);

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const scan = (centerCell: number, account = aliceKey.account) =>
    game.write.scan([centerCell], { account });
  const lastScan = async (of = player) => {
    const scanId = (await game.read.scanCount([of])) - 1n;
    return { scanId, record: await game.read.getScan([of, scanId]) };
  };
  const signalsOf = async (handles: readonly `0x${string}`[]): Promise<number[]> =>
    Promise.all(handles.map((euint8) => fhevm.helpers.decryptUint8({ euint8, ...asPlayer })));
  const arrive = async (of = player): Promise<void> => {
    await networkHelpers.time.increaseTo((await game.read.getPlayer([of])).arrivalTime);
  };

  void it('needs a detector', async function () {
    await game.write.travel([1, 1], { account: aliceKey.account });
    await arrive();
    await viem.assertions.revertWithCustomError(scan(65), game, 'DetectorNotOwned');
    assert.deepEqual(await game.read.scanChargesOf([player]), [0, 0n]);
    await game.write.travel([0, 1], { account: aliceKey.account });
    await arrive();
  });

  void it('is sold level by level and arrives fully charged', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([detectorSku(2), 1], { account: aliceKey.account }),
      game,
      'PrerequisiteMissing',
    );
    assert.equal(await purchase(connection, game, player, aliceKey, detectorSku(1)), true);
    assert.equal((await game.read.getPlayer([player])).detectorLevel, 1);
    assert.deepEqual(await game.read.scanChargesOf([player]), [2, 0n]);
  });

  void it('works at a lake only, once the player has arrived', async function () {
    await viem.assertions.revertWithCustomError(scan(65), game, 'NotAtLake');
    await game.write.travel([1, 1], { account: aliceKey.account });
    await viem.assertions.revertWithCustomError(scan(65), game, 'NotArrived');
    await arrive();
    await viem.assertions.revertWithCustomError(scan(144), game, 'UnknownCell');
  });

  void it('reports nothing, metal, or valuable for each cell of a 3 x 3 window', async function () {
    // Cell (5, 5) and its neighbors, row by row.
    const cells = [52, 53, 54, 64, 65, 66, 76, 77, 78];
    const expected: number[] = [];
    for (const [position, cellIndex] of cells.entries()) {
      const rolls = boundaryRolls(1, cellIndex);
      const roll = rolls[position % rolls.length];
      assert.ok(roll !== undefined);
      await game.write.setCellRoll([player, 1, cellIndex, roll]);
      expected.push(signalOf(1, cellIndex, roll));
    }
    assert.deepEqual([...new Set(expected)].sort(), [0, 1, 2]);

    await viem.assertions.emitWithArgs(scan(65), game, 'Scanned', [
      alice.account.address,
      1,
      65,
      1,
      0n,
    ]);
    const { record } = await lastScan();
    assert.equal(record.lakeId, 1);
    assert.equal(record.centerCell, 65);
    assert.equal(record.radius, 1);
    assert.deepEqual(await signalsOf(record.signals), expected);
  });

  void it('lets only the scanning player decrypt the signals', async function () {
    const { record } = await lastScan();
    for (const reader of [aliceKey, bob, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      for (const euint8 of record.signals) {
        await assert.rejects(fhevm.helpers.decryptUint8({ euint8, ...asReader }));
      }
    }
  });

  void it('clips the window at the grid edge and generates the cells it reads', async function () {
    assert.deepEqual(await game.read.cellStatus([player, 1, 13]), [false, 0n]);
    await scan(0);
    const { record } = await lastScan();
    // Corner cell (0, 0): the cells 0, 1, 12, and 13.
    assert.equal(record.signals.length, 4);
    const rolls: number[] = [];
    for (const cellIndex of [0, 1, 12, 13]) {
      assert.deepEqual(await game.read.cellStatus([player, 1, cellIndex]), [true, 0n]);
      const handle = await game.read.cellRollOf([player, 1, cellIndex]);
      // Nobody may decrypt a cell roll, the scanning player included.
      await assert.rejects(fhevm.helpers.decryptUint16({ euint16: handle, ...asPlayer }));
      rolls.push(await fhevm.cleartextDb.readUint16({ euint16: handle }));
    }
    assert.deepEqual(
      await signalsOf(record.signals),
      [0, 1, 12, 13].map((cellIndex, position) => signalOf(1, cellIndex, rolls[position] ?? 0)),
    );
    // A cell the scan generated is not cooling down: it can be cast at once.
    await game.write.cast([13, 1], { account: aliceKey.account });
  });

  void it('spends a charge per scan and gets one back per 30 minutes, up to two', async function () {
    const [charges, nextChargeAt] = await game.read.scanChargesOf([player]);
    assert.equal(charges, 0);
    await viem.assertions.revertWithCustomError(scan(65), game, 'NoScanCharge');

    await networkHelpers.time.increaseTo(nextChargeAt - 60n);
    assert.equal((await game.read.scanChargesOf([player]))[0], 0);
    await networkHelpers.time.increaseTo(nextChargeAt);
    assert.deepEqual(await game.read.scanChargesOf([player]), [1, nextChargeAt + 1_800n]);

    await networkHelpers.time.increase(10 * 3_600);
    assert.deepEqual(await game.read.scanChargesOf([player]), [2, 0n]);

    // The recharge clock starts when a charge leaves a full detector.
    await scan(65);
    const usedAt = await latestTime(connection);
    assert.deepEqual(await game.read.scanChargesOf([player]), [1, usedAt + 1_800n]);
    await networkHelpers.time.increase(900);
    await scan(65);
    assert.deepEqual(await game.read.scanChargesOf([player]), [0, usedAt + 1_800n]);
  });

  void it('does the same FHE work whatever the cells hold', async function () {
    await networkHelpers.time.increase(3_600);
    const measured: { globalHCU: number; maxHCUDepth: number }[] = [];
    for (const roll of [0, 65_535]) {
      for (const cellIndex of [52, 53, 54, 64, 65, 66, 76, 77, 78]) {
        await game.write.setCellRoll([player, 1, cellIndex, roll]);
      }
      const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(await scan(65));
      measured.push({ globalHCU, maxHCUDepth });
    }
    assert.deepEqual(measured[0], measured[1]);
  });

  void it('scans a 5 x 5 window from level 2 on and holds three charges at level 3', async function () {
    await game.write.travel([0, 1], { account: aliceKey.account });
    await arrive();
    assert.equal(await purchase(connection, game, player, aliceKey, detectorSku(2)), true);
    assert.deepEqual(await game.read.scanChargesOf([player]), [2, 0n]);
    assert.equal(await purchase(connection, game, player, aliceKey, detectorSku(3)), true);
    assert.deepEqual(await game.read.scanChargesOf([player]), [3, 0n]);

    await game.write.travel([1, 1], { account: aliceKey.account });
    await arrive();
    const hash = await scan(90);
    const { record } = await lastScan();
    assert.equal(record.radius, 2);
    assert.equal(record.signals.length, 25);
    // 25 cells, most of them new: within half of both HCU limits (PRD 12.7).
    const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
    assert.ok(globalHCU < 10_000_000, `total HCU ${globalHCU}`);
    assert.ok(maxHCUDepth < 2_500_000, `HCU depth ${maxHCUDepth}`);

    await scan(11);
    assert.equal((await lastScan()).record.signals.length, 9);
    // Level 3 gets a charge back every 15 minutes.
    const [charges, nextChargeAt] = await game.read.scanChargesOf([player]);
    assert.equal(charges, 1);
    assert.ok(nextChargeAt <= (await latestTime(connection)) + 900n);
    await networkHelpers.time.increaseTo(nextChargeAt);
    assert.equal((await game.read.scanChargesOf([player]))[0], 2);
  });

  void it('reads the common lakebed of Quarry Lake', async function () {
    await game.write.travel([0, 1], { account: aliceKey.account });
    await arrive();
    await game.write.grantPermit([player, 4]);
    await game.write.travel([4, 1], { account: aliceKey.account });
    await arrive();
    await game.write.setCellRoll([zeroAddress, 4, 0, 65_535]);
    await scan(0);
    const { record } = await lastScan();
    assert.equal((await signalsOf(record.signals))[0], 2);
    assert.deepEqual(await game.read.cellStatus([zeroAddress, 4, 13]), [true, 0n]);
    assert.deepEqual(await game.read.cellStatus([player, 4, 13]), [false, 0n]);
  });

  void it('is blocked while the game is paused', async function () {
    await networkHelpers.time.increase(3_600);
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(scan(0), game, 'GamePaused');
    await game.write.unpause({ account: owner.account });
  });
});
