import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fuelUnits, travelSeconds, TOW_TIME_FACTOR } from '@deeppull/game-data';
import { network } from 'hardhat';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';

void describe('travel', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });

  const profile = async () => game.read.getPlayer([player]);
  const travel = (destination: number, vehicleClass: number) =>
    game.write.travel([destination, vehicleClass], { account: alice.account });
  const arrive = async (): Promise<void> => {
    await networkHelpers.time.increaseTo((await profile()).arrivalTime);
  };

  void it('moves the player and sets the minimum travel time of 12 seconds per km (ADR 0018)', async function () {
    await travel(1, 1);
    const after = await profile();
    assert.equal(after.location, 1);
    assert.equal(after.vehicleClass, 1);
    assert.equal(after.arrivalTime, (await latestTime(connection)) + BigInt(travelSeconds(0, 1)));
  });

  void it('rejects a new trip before the arrival time', async function () {
    await viem.assertions.revertWithCustomError(travel(0, 1), game, 'NotArrived');
  });

  void it('rejects the current location and an unknown location', async function () {
    await arrive();
    await viem.assertions.revertWithCustomError(travel(1, 1), game, 'SameLocation');
    await viem.assertions.revertWithCustomError(travel(5, 1), game, 'UnknownLocation');
  });

  void it('reaches every lake without a permit (ADR 0014)', async function () {
    for (const lakeId of [2, 3, 4, 1]) {
      await travel(lakeId, 1);
      assert.equal((await profile()).location, lakeId);
      await arrive();
    }
    assert.equal((await profile()).trips, 0);
  });

  void it('rejects a vehicle the player does not own', async function () {
    await viem.assertions.revertWithCustomError(travel(0, 2), game, 'VehicleNotOwned');
  });

  void it('counts a round trip when the player is back in Town', async function () {
    await travel(0, 1);
    assert.equal((await profile()).trips, 1);
    await arrive();
  });

  void it('burns fuel by distance and vehicle', async function () {
    await game.write.setMagnetLevel([player, 2, 1]);
    await game.write.setFuel([player, 2, 200]);
    await travel(4, 2);
    const after = await profile();
    assert.equal(after.vehicleClass, 2);
    assert.equal(after.fuel[1], 200 - fuelUnits(0, 4, 2));
    assert.equal(after.arrivalTime, (await latestTime(connection)) + BigInt(travelSeconds(0, 4)));
    await arrive();
  });

  void it('allows a vehicle change only in Town', async function () {
    await viem.assertions.revertWithCustomError(travel(3, 1), game, 'VehicleChangeOutsideTown');
  });

  void it('adds both distances from Town for a trip between two lakes', async function () {
    await travel(3, 2);
    const after = await profile();
    assert.equal(after.fuel[1], 200 - fuelUnits(0, 4, 2) - fuelUnits(4, 3, 2));
    assert.equal(after.arrivalTime, (await latestTime(connection)) + BigInt(travelSeconds(4, 3)));
    await arrive();
    await travel(0, 2);
    await arrive();
  });

  void it('rejects a vehicle the lake does not allow', async function () {
    await game.write.setMagnetLevel([player, 4, 1]);
    await game.write.setFuel([player, 4, 1_600]);
    // The crane truck cannot cross the bridge to Village Pond.
    await viem.assertions.revertWithCustomError(travel(1, 4), game, 'VehicleNotAllowed');
    // The forest roads take the starter car and the pickup only.
    await game.write.setMagnetLevel([player, 3, 1]);
    await game.write.setFuel([player, 3, 600]);
    await viem.assertions.revertWithCustomError(travel(2, 3), game, 'VehicleNotAllowed');
  });

  void it('rejects a trip the tank cannot cover', async function () {
    await game.write.setFuel([player, 2, fuelUnits(0, 4, 2) - 1]);
    await viem.assertions.revertWithCustomError(travel(4, 2), game, 'NotEnoughFuel');
  });
});

void describe('towing', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });
  await game.write.setMagnetLevel([player, 2, 1]);

  const profile = async () => game.read.getPlayer([player]);
  const arrive = async (): Promise<void> => {
    await networkHelpers.time.increaseTo((await profile()).arrivalTime);
  };
  const tow = () => game.write.towToTown({ account: alice.account });
  const coins = async (): Promise<bigint> =>
    fhevm.helpers.decryptUint64({
      euint64: await game.read.coinsOf([player]),
      contractAddress: game.address,
      userAddress: player,
    });

  void it('is refused in Town', async function () {
    await viem.assertions.revertWithCustomError(tow(), game, 'NotAtLake');
  });

  void it('is refused for the starter car, which needs no fuel', async function () {
    await game.write.travel([1, 1], { account: alice.account });
    await arrive();
    await viem.assertions.revertWithCustomError(tow(), game, 'TowNotNeeded');
    await game.write.travel([0, 1], { account: alice.account });
    await arrive();
  });

  void it('is refused while the tank still covers the way back', async function () {
    await game.write.setFuel([player, 2, 2 * fuelUnits(0, 4, 2)]);
    await game.write.travel([4, 2], { account: alice.account });
    await viem.assertions.revertWithCustomError(tow(), game, 'NotArrived');
    await arrive();
    await viem.assertions.revertWithCustomError(tow(), game, 'TowNotNeeded');
  });

  void it('brings the vehicle home at TOW_TIME_FACTOR times the travel time and charges the fee', async function () {
    await game.write.setFuel([player, 2, fuelUnits(0, 4, 2) - 1]);
    await game.write.setCoins([player, 1_000n]);
    await tow();
    const after = await profile();
    assert.equal(after.location, 0);
    assert.equal(
      after.arrivalTime,
      (await latestTime(connection)) + BigInt(TOW_TIME_FACTOR * travelSeconds(4, 0)),
    );
    // The pickup's tow fee is 450 coins (PRD 8.3, ADR 0017).
    assert.equal(await coins(), 550n);
  });

  void it('never takes the balance below zero', async function () {
    await arrive();
    await game.write.setFuel([player, 2, fuelUnits(0, 4, 2)]);
    await game.write.travel([4, 2], { account: alice.account });
    await arrive();
    await game.write.setCoins([player, 100n]);
    await tow();
    assert.equal(await coins(), 0n);
  });
});

void describe('season bounds', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { alice, aliceKey } = await namedWallets(connection);

  void it('rejects gameplay before the season starts and after it ends', async function () {
    const { game } = await deployGame(connection, {
      startsInSeconds: 1_000n,
      lengthSeconds: 5_000n,
    });
    await game.write.register(
      [aliceKey.account.address, (await latestTime(connection)) + 7n * DAY],
      { account: alice.account },
    );
    await viem.assertions.revertWithCustomError(
      game.write.travel([1, 1], { account: alice.account }),
      game,
      'SeasonNotStarted',
    );
    await networkHelpers.time.increase(1_100);
    await game.write.travel([1, 1], { account: alice.account });
    await networkHelpers.time.increase(6_000);
    await viem.assertions.revertWithCustomError(
      game.write.travel([0, 1], { account: alice.account }),
      game,
      'SeasonEnded',
    );
  });
});
