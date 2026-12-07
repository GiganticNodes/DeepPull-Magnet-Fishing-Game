import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BEGINNER_LUCK_CASTS,
  CABLE_LEVEL_PRICES,
  cableSku,
  missionReward,
  missionsForDay,
} from '@deeppull/game-data';
import { network } from 'hardhat';

import {
  DAY,
  deployGame,
  latestTime,
  namedWallets,
  purchase,
  skipBeginnerLuck,
} from '../helpers/game.ts';
import { castUntil } from '../helpers/lakebed.ts';

void describe('daily missions', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, stranger } = await namedWallets(connection);

  // Start on a day that posts the missions 0, 2, and 4: the next day posts 1, 3, and 5.
  let firstDay = (await latestTime(connection)) / DAY + 1n;
  while (firstDay % 6n !== 0n) firstDay += 1n;
  await networkHelpers.time.increaseTo(firstDay * DAY + 60n);
  const day = Number(firstDay);

  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });
  await game.write.setCoins([player, 10_000n]);
  // The casts below hook a planted empty cell: beginner luck would bypass it.
  await skipBeginnerLuck(game, player);
  /** Coins a mission pays the starter car (class 1) or the heavy truck (class 3). */
  const reward = (missionId: number, vehicleClass: 1 | 3 = 1): bigint =>
    BigInt(missionReward(missionId, vehicleClass));
  /** The coins left after the cable level 2 bought by the purchase mission. */
  const AFTER_CABLE = 10_000n - BigInt(CABLE_LEVEL_PRICES[1]);

  const claim = (ofDay: number, index: number, account = aliceKey.account) =>
    game.write.claimMission([ofDay, index], { account });
  const coins = async (): Promise<bigint> =>
    fhevm.helpers.decryptUint64({
      euint64: await game.read.coinsOf([player]),
      contractAddress: game.address,
      userAddress: player,
    });
  const travel = async (destination: number): Promise<void> => {
    await game.write.travel([destination, 1], { account: aliceKey.account });
    await networkHelpers.time.increaseTo((await game.read.getPlayer([player])).arrivalTime);
  };
  /** Casts at cells that hold nothing, so that the coins and the cargo stay as they are. */
  const castEmpty = async (lakeId: number, cells: readonly number[]): Promise<void> => {
    for (const cell of cells) {
      await game.write.setCellRoll([player, lakeId, cell, 0]);
      await networkHelpers.time.increase(20);
      // Only a hooked cast surely meets the empty cell; misses are undone.
      await castUntil({ connection, game, player, sender: aliceKey, cell, toolClass: 1 }, true);
    }
  };
  /** The coins once the five missions below are claimed. */
  const ALL_CLAIMED = AFTER_CABLE + reward(4) + reward(0) + reward(2) + reward(3) + reward(1, 3);
  const range = (from: number, count: number): number[] =>
    Array.from({ length: count }, (_, offset) => from + offset);

  void it('posts three of the six missions per day, alternating', function () {
    assert.deepEqual(missionsForDay(day), [0, 2, 4]);
    assert.deepEqual(missionsForDay(day + 1), [1, 3, 5]);
  });

  void it('refuses a mission the player has not completed', async function () {
    for (const index of [0, 1, 2]) {
      await viem.assertions.revertWithCustomError(claim(day, index), game, 'MissionNotComplete');
    }
  });

  void it('pays the purchase mission once', async function () {
    assert.equal(await purchase(connection, game, player, aliceKey, cableSku(2)), true);
    assert.equal(await coins(), AFTER_CABLE);
    await viem.assertions.emitWithArgs(claim(day, 2), game, 'MissionClaimed', [
      alice.account.address,
      day,
      2,
      reward(4),
    ]);
    assert.equal(await coins(), AFTER_CABLE + reward(4));
    assert.equal(await game.read.missionClaimedOf([player, day]), 0b100);
    await viem.assertions.revertWithCustomError(claim(day, 2), game, 'MissionAlreadyClaimed');
  });

  void it('counts the casts of today: 19 are not enough, 20 are', async function () {
    await travel(1);
    await castEmpty(1, range(0, 19));
    const snapshot = await game.read.daySnapshotOf([player]);
    assert.equal(snapshot.day, day);
    assert.equal(snapshot.casts, BEGINNER_LUCK_CASTS);
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day, 0),
      game,
      'MissionNotComplete',
      [19, 20],
    );
    await castEmpty(1, [19]);
    await claim(day, 0);
    assert.equal(await coins(), AFTER_CABLE + reward(4) + reward(0));
  });

  void it('counts casts in two different lakes', async function () {
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day, 1),
      game,
      'MissionNotComplete',
      [1, 2],
    );
    await travel(2);
    await castEmpty(2, [0]);
    await claim(day, 1);
    assert.equal(await coins(), AFTER_CABLE + reward(4) + reward(0) + reward(2));
    assert.equal(await game.read.missionClaimedOf([player, day]), 0b111);
  });

  void it('accepts the current day, the positions 0 to 2, and players only', async function () {
    await viem.assertions.revertWithCustomError(claim(day + 1, 0), game, 'WrongMissionDay');
    await viem.assertions.revertWithCustomError(claim(day - 1, 0), game, 'WrongMissionDay');
    await viem.assertions.revertWithCustomError(claim(day, 3), game, 'UnknownMission');
    await viem.assertions.revertWithCustomError(
      claim(day, 0, stranger.account),
      game,
      'NotAPlayer',
    );
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(claim(day, 0), game, 'GamePaused');
    await game.write.unpause({ account: owner.account });
  });

  void it('counts three round trips to a lake and back', async function () {
    await networkHelpers.time.increaseTo((firstDay + 1n) * DAY + 60n);
    // The way home from Forest Lake is the first trip of the new day.
    await travel(0);
    await travel(1);
    await travel(0);
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day + 1, 1),
      game,
      'MissionNotComplete',
      [2, 3],
    );
    await travel(1);
    await travel(0);
    await claim(day + 1, 1);
    assert.equal(await coins(), AFTER_CABLE + reward(4) + reward(0) + reward(2) + reward(3));
  });

  void it('counts casts beyond the Shore zone and pays by the highest vehicle owned', async function () {
    await travel(1);
    // Ten cells of the Mid zone, which the level 2 cable reaches.
    const midCells = [...range(26, 8), 38, 39];
    await castEmpty(1, midCells.slice(0, 9));
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day + 1, 0),
      game,
      'MissionNotComplete',
      [9, 10],
    );
    await castEmpty(1, midCells.slice(9));
    // The player now owns the heavy truck: a reward unit pays 900 instead of 50.
    await game.write.setMagnetLevel([player, 3, 1]);
    assert.equal(reward(1, 3), 1_800n);
    await viem.assertions.emitWithArgs(claim(day + 1, 0), game, 'MissionClaimed', [
      alice.account.address,
      day + 1,
      0,
      reward(1, 3),
    ]);
    assert.equal(await coins(), ALL_CLAIMED);
  });

  void it('keeps the museum mission open until a find is registered', async function () {
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day + 1, 2),
      game,
      'MissionNotComplete',
      [0, 1],
    );
  });

  void it('does not count what was done on an earlier day', async function () {
    await networkHelpers.time.increaseTo((firstDay + 2n) * DAY + 60n);
    // Day 2 posts the 20 casts again at position 2. The 30 casts of the days before are gone.
    assert.deepEqual(missionsForDay(day + 2), [2, 4, 0]);
    await viem.assertions.revertWithCustomErrorWithArgs(
      claim(day + 2, 2),
      game,
      'MissionNotComplete',
      [0, 20],
    );
    assert.equal(await coins(), ALL_CLAIMED);
  });
});
