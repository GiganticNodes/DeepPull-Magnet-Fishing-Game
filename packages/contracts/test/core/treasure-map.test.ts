import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TIER, getLakeZoneTable, lakebedEntryByCode, lookupPlain } from '@deeppull/game-data';
import { network } from 'hardhat';
import { zeroHash } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';
import { anchorOf } from '../helpers/lakebed.ts';

void describe('treasure maps', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, bob, bobKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;

  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const useMap = (cellIndex: number, account = aliceKey.account) =>
    game.write.useTreasureMap([cellIndex, anchorOf(cellIndex)], { account });
  const maps = async (of = player): Promise<number> => {
    const handle = await game.read.mapCountOf([of]);
    return handle === zeroHash
      ? 0
      : fhevm.helpers.decryptUint8({
          euint8: handle,
          contractAddress: game.address,
          userAddress: of,
        });
  };
  const rollOf = async (cellIndex: number, of = player): Promise<number> =>
    fhevm.cleartextDb.readUint16({ euint16: await game.read.cellRollOf([of, 1, cellIndex]) });
  const arrive = async (of = player): Promise<void> => {
    await networkHelpers.time.increaseTo((await game.read.getPlayer([of])).arrivalTime);
  };

  void it('works at a private lake only, on a cell the cable reaches', async function () {
    await game.write.setMapCount([player, 3]);
    await viem.assertions.revertWithCustomError(useMap(1), game, 'NotAtLake');
    await game.write.travel([1, 1], { account: aliceKey.account });
    await viem.assertions.revertWithCustomError(useMap(1), game, 'NotArrived');
    await arrive();
    await viem.assertions.revertWithCustomError(useMap(144), game, 'UnknownCell');
    // From the west bank (0, 5) a level 1 cable reaches 3 cells: (4, 5) is too far, and the
    // anchor must be a shore cell (ADR 0016).
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.useTreasureMap([64, 60], { account: aliceKey.account }),
      game,
      'OutOfReach',
      [60, 64],
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.useTreasureMap([64, 63], { account: aliceKey.account }),
      game,
      'NotAShoreCell',
      [63],
    );
    assert.equal(await maps(), 3);
  });

  void it('puts an Epic or Legendary item into the cell and spends one map', async function () {
    const { tTreasure } = getLakeZoneTable(1, 0);
    for (const [used, cellIndex] of [1, 2, 13].entries()) {
      await game.write.setCellRoll([player, 1, cellIndex, 0]);
      if (used === 0) {
        await viem.assertions.emitWithArgs(useMap(cellIndex), game, 'MapUsed', [
          alice.account.address,
          1,
          cellIndex,
        ]);
      } else {
        await useMap(cellIndex);
      }
      const roll = await rollOf(cellIndex);
      assert.ok(roll >= tTreasure, `roll ${roll} is below the treasure range`);
      const entry = lakebedEntryByCode(lookupPlain(1, 0, roll).code);
      assert.ok(entry.kind === 'item' && entry.tier >= TIER.epic, `code ${entry.code}`);
      assert.equal(await maps(), 2 - used);
    }
  });

  void it('changes nothing without a map, with the same FHE work', async function () {
    assert.equal(await maps(), 0);
    await game.write.setCellRoll([player, 1, 3, 4_321]);
    const withoutMap = await fhevm.computeTransactionHCU(await useMap(3));
    assert.equal(await rollOf(3), 4_321);
    assert.equal(await maps(), 0);

    await game.write.setMapCount([player, 1]);
    await game.write.setCellRoll([player, 1, 4, 4_321]);
    const withMap = await fhevm.computeTransactionHCU(await useMap(4));
    assert.notEqual(await rollOf(4), 4_321);
    assert.equal(withMap.globalHCU, withoutMap.globalHCU);
    assert.equal(withMap.maxHCUDepth, withoutMap.maxHCUDepth);
    // PRD 12.7: below 10% of the total limit and below 1 million of depth, which the 16 bit
    // remainder dominates.
    assert.ok(withMap.globalHCU < 2_000_000, `total HCU ${withMap.globalHCU}`);
    assert.ok(withMap.maxHCUDepth < 1_000_000, `HCU depth ${withMap.maxHCUDepth}`);
  });

  void it('generates a cell that was never touched, map or not', async function () {
    assert.equal(await game.read.cellStatus([player, 1, 5]), false);
    await useMap(5);
    assert.equal(await game.read.cellStatus([player, 1, 5]), true);

    // Bob never held a map: his counter was never written.
    await game.write.travel([1, 1], { account: bobKey.account });
    await arrive(bob.account.address);
    await useMap(5, bobKey.account);
    assert.equal(await game.read.cellStatus([bob.account.address, 1, 5]), true);
    assert.equal(await maps(bob.account.address), 0);
  });

  void it('keeps the cell roll from everybody and the counter to the wallet', async function () {
    const cellHandle = await game.read.cellRollOf([player, 1, 4]);
    const mapHandle = await game.read.mapCountOf([player]);
    for (const reader of [alice, aliceKey, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint16({ euint16: cellHandle, ...asReader }));
    }
    for (const reader of [aliceKey, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptUint8({ euint8: mapHandle, ...asReader }));
    }
    assert.equal(await fhevm.helpers.decryptUint8({ euint8: mapHandle, ...asPlayer }), 0);
  });

  void it('is refused at Quarry Lake and while the game is paused', async function () {
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(useMap(1), game, 'GamePaused');
    await game.write.unpause({ account: owner.account });

    await game.write.setMapCount([player, 1]);
    await game.write.travel([4, 1], { account: aliceKey.account });
    await arrive();
    await viem.assertions.revertWithCustomError(useMap(1), game, 'MapsNotAllowedHere');
    assert.equal(await maps(), 1);
  });
});
