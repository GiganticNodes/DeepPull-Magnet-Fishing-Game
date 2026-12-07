import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SELL_ITEMS_BATCH_MAX,
  TREASURE_MAP_CODE,
  containerTableByCode,
  containerTierForRoll,
  contentCode,
  contentValue,
  contentValueOfCode,
  contentValueTable,
  unpackOutcomeWord,
  type ContentVariant,
  type TierIndex,
} from '@deeppull/game-data';
import { network } from 'hardhat';
import { zeroHash } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';
import { anchorOf, POND_SHORE_CODE, wordOfCode } from '../helpers/lakebed.ts';

const VAULT_SAFE = 57;
const BOTTLE_CAPS = wordOfCode(POND_SHORE_CODE.bottleCaps);
const GRENADE = wordOfCode(POND_SHORE_CODE.oldGrenade);
const SAFE = wordOfCode(VAULT_SAFE);

/** A tier roll that opens the Vault Safe to `tier`. */
function tierRollFor(tier: TierIndex): number {
  const table = containerTableByCode(VAULT_SAFE);
  for (let roll = 0; roll < 256; roll += 1) {
    if (containerTierForRoll(table, roll) === tier) return roll;
  }
  throw new Error(`The Vault Safe never opens to tier ${tier}.`);
}

/** Weight and value fields of an outcome word. */
function fieldsOf(word: bigint): { grams: bigint; value: bigint } {
  const { grams, value } = unpackOutcomeWord(word);
  return { grams: BigInt(grams), value: BigInt(value) };
}

/**
 * Selling chosen records of a hold (ADR 0019). The cargo of a hold is the sum of what its unsold
 * records brought in, so these tests keep the cargo equal to the records they push.
 */
void describe('selling items one by one', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, bob, bobKey, stranger } = await namedWallets(connection);
  const { game, seasonEnd } = await deployGame(connection);
  const player = alice.account.address;
  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const asKey = { account: aliceKey.account };
  const sell = (ids: readonly bigint[], vehicleClass = 1) =>
    game.write.sellItems([vehicleClass, [...ids]], asKey);
  const decrypt64 = async (handle: `0x${string}`): Promise<bigint> =>
    handle === zeroHash ? 0n : fhevm.helpers.decryptUint64({ euint64: handle, ...asPlayer });
  const coins = async (): Promise<bigint> => decrypt64(await game.read.coinsOf([player]));
  const earnings = async (): Promise<bigint> =>
    decrypt64(await game.read.lifetimeEarningsOf([player]));
  const cargo = async (vehicleClass = 1): Promise<{ grams: bigint; value: bigint }> => {
    const [gramsHandle, valueHandle] = await game.read.cargoOf([player, vehicleClass]);
    const grams =
      gramsHandle === zeroHash
        ? 0n
        : BigInt(await fhevm.helpers.decryptUint32({ euint32: gramsHandle, ...asPlayer }));
    return { grams, value: await decrypt64(valueHandle) };
  };
  const arrive = async (): Promise<void> => {
    await networkHelpers.time.increaseTo((await game.read.getPlayer([player])).arrivalTime);
  };
  const lastId = async (): Promise<bigint> => (await game.read.recordCount([player])) - 1n;
  /** Appends a record and adds what it brings to the hold, as a cast would. */
  const pushCaught = async (word: bigint, vehicleClass = 1): Promise<bigint> => {
    const before = await cargo(vehicleClass);
    const { grams, value } = fieldsOf(word);
    await game.write.setCargo([
      player,
      vehicleClass,
      Number(before.grams + grams),
      before.value + value,
    ]);
    await game.write.pushRecord([player, vehicleClass, word]);
    return lastId();
  };
  /** Appends a caught Vault Safe and opens it to `tier` and `variant`. */
  const pushOpenedSafe = async (tier: TierIndex, variant: ContentVariant): Promise<bigint> => {
    const before = await cargo();
    await game.write.setCargo([
      player,
      1,
      Number(before.grams + fieldsOf(SAFE).grams),
      before.value,
    ]);
    await game.write.pushAndOpen([player, 1, SAFE, tierRollFor(tier), variant]);
    return lastId();
  };

  void it('looks content values up from a table that agrees with the catalog', function () {
    assert.equal(contentValueOfCode(0), 0);
    assert.equal(contentValueOfCode(TREASURE_MAP_CODE), 0);
    for (let code = 101; code <= 124; code += 1) {
      assert.equal(contentValueOfCode(code), contentValue(code), `content ${code}`);
    }
    assert.ok(contentValueTable().length <= 8);
  });

  void it('sells chosen catches of a real haul and leaves the rest in the hold', async function () {
    // The first casts of a wallet are beginner casts (ADR 0017): every one is a catch.
    await game.write.travel([1, 1], asKey);
    await arrive();
    const ids: bigint[] = [];
    for (const cell of [1, 2, 3]) {
      await game.write.cast([cell, 1, anchorOf(cell)], asKey);
      ids.push(await lastId());
      await networkHelpers.time.increase(20);
    }
    await game.write.travel([0, 1], asKey);
    await arrive();

    const words = await Promise.all(
      ids.map(async (id) => decrypt64((await game.read.getRecord([player, id])).outcome)),
    );
    const held = await cargo();
    const [first, second, third] = words.map(fieldsOf);
    assert.ok(first && second && third);
    assert.equal(held.grams, first.grams + second.grams + third.grams);
    assert.equal(held.value, first.value + second.value + third.value);

    const coinsBefore = await coins();
    const sold = [ids[0] ?? 0n, ids[2] ?? 0n];
    await viem.assertions.emitWithArgs(sell(sold), game, 'ItemsSold', [player, 1, sold]);
    assert.equal(await coins(), coinsBefore + first.value + third.value);
    assert.equal(await earnings(), first.value + third.value);
    assert.deepEqual(await cargo(), { grams: second.grams, value: second.value });
    for (const id of sold) assert.equal((await game.read.getRecord([player, id])).sold, true);
    assert.equal((await game.read.getRecord([player, ids[1] ?? 0n])).sold, false);
    const profile = await game.read.getPlayer([player]);
    assert.equal(profile.sales, 1);
    assert.equal(profile.cargoEpoch[0], 0, 'a sale of single items keeps the epoch');

    // Selling all afterwards sells only what is left: nothing is paid twice.
    await game.write.sellCargo([1], asKey);
    assert.equal(await coins(), coinsBefore + first.value + second.value + third.value);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
    await viem.assertions.revertWithCustomErrorWithArgs(sell([ids[1] ?? 0n]), game, 'RecordSold', [
      ids[1] ?? 0n,
    ]);
  });

  void it('sells an opened container for its content and takes its weight out', async function () {
    const kept = await pushCaught(BOTTLE_CAPS);
    const safe = await pushOpenedSafe(4, 2);
    const content = contentCode(4, 2);
    const held = await cargo();
    assert.equal(held.value, fieldsOf(BOTTLE_CAPS).value + BigInt(contentValue(content)));

    const coinsBefore = await coins();
    await sell([safe]);
    assert.equal(await coins(), coinsBefore + BigInt(contentValue(content)));
    assert.deepEqual(await cargo(), fieldsOf(BOTTLE_CAPS));
    await sell([kept]);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
  });

  void it('sells an opened catch that held no container for the catch alone', async function () {
    await pushCaught(BOTTLE_CAPS);
    const id = await lastId();
    await game.write.openContainer([id], asKey);
    const coinsBefore = await coins();
    await sell([id]);
    assert.equal(await coins(), coinsBefore + fieldsOf(BOTTLE_CAPS).value);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
  });

  void it('sells a container that held the Torn Treasure Map for nothing', async function () {
    const safe = await pushOpenedSafe(3, 3);
    assert.equal(contentCode(3, 3), TREASURE_MAP_CODE);
    const coinsBefore = await coins();
    await sell([safe]);
    assert.equal(await coins(), coinsBefore);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
  });

  void it('sells a closed container for nothing, after which it cannot be opened', async function () {
    const safe = await pushCaught(SAFE);
    const coinsBefore = await coins();
    await sell([safe]);
    assert.equal(await coins(), coinsBefore);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.openContainer([safe], asKey),
      game,
      'RecordSold',
      [safe],
    );
  });

  void it('sells a record that never entered the cargo for nothing', async function () {
    await game.write.pushRecord([player, 1, 0n]);
    const empty = await lastId();
    const coinsBefore = await coins();
    await sell([empty]);
    assert.equal(await coins(), coinsBefore);
    assert.equal((await game.read.getRecord([player, empty])).sold, true);
  });

  void it('pays the bounty of a defused hazard only when the kit was owned at the cast', async function () {
    // Without the kit the penalty was taken from the coins and nothing entered the hold.
    await game.write.pushRecord([player, 1, GRENADE]);
    const penalty = await lastId();
    const coinsBefore = await coins();
    await sell([penalty]);
    assert.equal(await coins(), coinsBefore);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });

    // With the kit the bounty entered the hold, and no weight did.
    await game.write.setBombKit([player, true]);
    const { value: bounty } = fieldsOf(GRENADE);
    await game.write.setCargo([player, 1, 0, bounty]);
    await game.write.pushRecord([player, 1, GRENADE]);
    const defused = await lastId();
    assert.equal((await game.read.getRecord([player, defused])).bombKit, true);
    await sell([defused]);
    assert.equal(await coins(), coinsBefore + bounty);
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
    await game.write.setBombKit([player, false]);
  });

  void it('sells a full batch in one call and refuses a larger one', async function () {
    const ids: bigint[] = [];
    for (let index = 0; index < SELL_ITEMS_BATCH_MAX + 1; index += 1) {
      ids.push(await pushCaught(BOTTLE_CAPS));
    }
    await viem.assertions.revertWithCustomErrorWithArgs(sell(ids), game, 'InvalidSaleBatch', [
      BigInt(ids.length),
    ]);
    await viem.assertions.revertWithCustomErrorWithArgs(sell([]), game, 'InvalidSaleBatch', [0n]);
    const coinsBefore = await coins();
    await sell(ids.slice(0, SELL_ITEMS_BATCH_MAX));
    assert.equal(
      await coins(),
      coinsBefore + BigInt(SELL_ITEMS_BATCH_MAX) * fieldsOf(BOTTLE_CAPS).value,
    );
    await sell(ids.slice(SELL_ITEMS_BATCH_MAX));
    assert.deepEqual(await cargo(), { grams: 0n, value: 0n });
  });

  void it('refuses a record sold before, or named twice in one sale', async function () {
    const id = await pushCaught(BOTTLE_CAPS);
    const other = await pushCaught(BOTTLE_CAPS);
    await viem.assertions.revertWithCustomErrorWithArgs(sell([other, other]), game, 'RecordSold', [
      other,
    ]);
    await sell([id]);
    await viem.assertions.revertWithCustomErrorWithArgs(sell([id]), game, 'RecordSold', [id]);
    // A refused sale marks nothing: the valid record of the batch is still for sale.
    await viem.assertions.revertWithCustomError(sell([other, id]), game, 'RecordSold');
    assert.equal((await game.read.getRecord([player, other])).sold, false);
    await sell([other]);
  });

  void it('refuses a record of another hold, an unknown record, or a record of another player', async function () {
    await game.write.setMagnetLevel([player, 2, 1]);
    const inPickup = await pushCaught(BOTTLE_CAPS, 2);
    await viem.assertions.revertWithCustomErrorWithArgs(sell([inPickup], 1), game, 'WrongHold', [
      inPickup,
      1,
    ]);
    await sell([inPickup], 2);

    const unknown = (await lastId()) + 1n;
    await viem.assertions.revertWithCustomErrorWithArgs(sell([unknown]), game, 'UnknownRecord', [
      unknown,
    ]);

    // Records belong to their wallet: Bob naming Alice's record sells nothing of hers.
    const hers = await pushCaught(BOTTLE_CAPS);
    await viem.assertions.revertWithCustomErrorWithArgs(
      game.write.sellItems([1, [hers]], { account: bobKey.account }),
      game,
      'UnknownRecord',
      [hers],
    );
    for (const intruder of [stranger, owner]) {
      await viem.assertions.revertWithCustomError(
        game.write.sellItems([1, [hers]], { account: intruder.account }),
        game,
        'NotAPlayer',
      );
    }
    assert.equal((await game.read.getRecord([player, hers])).sold, false);
    await sell([hers]);
  });

  void it('refuses a hold the player does not own', async function () {
    const id = await pushCaught(BOTTLE_CAPS);
    for (const vehicleClass of [0, 3, 5]) {
      await viem.assertions.revertWithCustomError(
        sell([id], vehicleClass),
        game,
        'VehicleNotOwned',
      );
    }
    await sell([id]);
  });

  void it('sells in Town only, once arrived', async function () {
    const id = await pushCaught(BOTTLE_CAPS);
    await game.write.travel([1, 1], asKey);
    await viem.assertions.revertWithCustomError(sell([id]), game, 'NotInTown');
    await arrive();
    await viem.assertions.revertWithCustomError(sell([id]), game, 'NotInTown');
    await game.write.travel([0, 1], asKey);
    await viem.assertions.revertWithCustomError(sell([id]), game, 'NotArrived');
    await arrive();
    await sell([id]);
  });

  void it('keeps selling possible while the game is paused', async function () {
    const id = await pushCaught(BOTTLE_CAPS);
    await game.write.pause({ account: owner.account });
    await sell([id]);
    await game.write.unpause({ account: owner.account });
  });

  void it('lets only the wallet decrypt the coins, the earnings, and the cargo after a sale', async function () {
    const kept = await pushCaught(BOTTLE_CAPS);
    const sold = await pushCaught(BOTTLE_CAPS);
    await sell([sold]);
    const [gramsHandle, valueHandle] = await game.read.cargoOf([player, 1]);
    const handles64 = [
      await game.read.coinsOf([player]),
      await game.read.lifetimeEarningsOf([player]),
      valueHandle,
    ];
    assert.deepEqual(await cargo(), fieldsOf(BOTTLE_CAPS));
    for (const reader of [aliceKey, bob, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      for (const euint64 of handles64) {
        await assert.rejects(fhevm.helpers.decryptUint64({ euint64, ...asReader }));
      }
      await assert.rejects(fhevm.helpers.decryptUint32({ euint32: gramsHandle, ...asReader }));
    }
    // Nothing of the sold record becomes public.
    const { outcome } = await game.read.getRecord([player, sold]);
    await assert.rejects(
      fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [outcome] }),
    );
    await sell([kept]);
  });

  void it('closes when the season ends', async function () {
    const id = await pushCaught(BOTTLE_CAPS);
    await networkHelpers.time.increaseTo(seasonEnd);
    await viem.assertions.revertWithCustomError(sell([id]), game, 'SeasonEnded');
  });
});
