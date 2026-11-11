import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { COSMETIC_SLOT_BITS, cosmeticSku } from '@deeppull/game-data';
import { network } from 'hardhat';

import { DAY, deployGame, latestTime, namedWallets, purchase } from '../helpers/game.ts';

/** Cosmetic ids used below (PRD 8.18). */
const BUCKET_HAT = 1;
const HARD_HAT = 2;
const PICKUP_SOLID_PAINT = 10;
const ANCHOR_STICKER = 19;

/** Equip slots used below. */
const HAT_SLOT = 0;
const VEST_SLOT = 1;
const STARTER_CAR_PAINT_SLOT = 3;
const PICKUP_PAINT_SLOT = 4;
const STARTER_CAR_STICKER_SLOT = 7;
const CRANE_STICKER_SLOT = 10;

void describe('cosmetics', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { owner, alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });
  await game.write.setCoins([player, 100_000n]);

  const profile = async () => game.read.getPlayer([player]);
  const owns = async (cosmeticId: number): Promise<boolean> =>
    (((await profile()).cosmeticsOwned >> BigInt(cosmeticId)) & 1n) === 1n;
  const shown = async (slot: number): Promise<number> =>
    Number(((await profile()).cosmeticsEquipped >> BigInt(COSMETIC_SLOT_BITS * slot)) & 31n);
  const equip = (slot: number, cosmeticId: number) =>
    game.write.equipCosmetic([slot, cosmeticId], { account: aliceKey.account });
  const request = (cosmeticId: number) =>
    game.write.requestPurchase([cosmeticSku(cosmeticId), 1], { account: aliceKey.account });

  void it('sells a cosmetic once and counts it as a purchase', async function () {
    assert.equal(await owns(BUCKET_HAT), false);
    assert.equal(await purchase(connection, game, player, aliceKey, cosmeticSku(BUCKET_HAT)), true);
    assert.equal(await owns(BUCKET_HAT), true);
    assert.equal((await profile()).purchases, 1);
    await viem.assertions.revertWithCustomError(request(BUCKET_HAT), game, 'PrerequisiteMissing');
  });

  void it('sells a paint only for a vehicle the player owns', async function () {
    await viem.assertions.revertWithCustomError(
      request(PICKUP_SOLID_PAINT),
      game,
      'PrerequisiteMissing',
    );
    await game.write.setMagnetLevel([player, 2, 1]);
    assert.equal(
      await purchase(connection, game, player, aliceKey, cosmeticSku(PICKUP_SOLID_PAINT)),
      true,
    );
    assert.equal(await owns(PICKUP_SOLID_PAINT), true);
  });

  void it('shows an owned cosmetic in a slot it fits', async function () {
    await viem.assertions.emitWithArgs(equip(HAT_SLOT, BUCKET_HAT), game, 'CosmeticEquipped', [
      alice.account.address,
      HAT_SLOT,
      BUCKET_HAT,
    ]);
    await equip(PICKUP_PAINT_SLOT, PICKUP_SOLID_PAINT);
    assert.equal(await shown(HAT_SLOT), BUCKET_HAT);
    assert.equal(await shown(PICKUP_PAINT_SLOT), PICKUP_SOLID_PAINT);
    assert.equal(await shown(VEST_SLOT), 0);
  });

  void it('puts one sticker on several vehicles', async function () {
    assert.equal(
      await purchase(connection, game, player, aliceKey, cosmeticSku(ANCHOR_STICKER)),
      true,
    );
    await equip(STARTER_CAR_STICKER_SLOT, ANCHOR_STICKER);
    await equip(CRANE_STICKER_SLOT, ANCHOR_STICKER);
    assert.equal(await shown(STARTER_CAR_STICKER_SLOT), ANCHOR_STICKER);
    assert.equal(await shown(CRANE_STICKER_SLOT), ANCHOR_STICKER);
    assert.equal(await shown(HAT_SLOT), BUCKET_HAT);
  });

  void it('refuses an unknown slot, a cosmetic that is not owned, and one that does not fit', async function () {
    await viem.assertions.revertWithCustomError(equip(12, BUCKET_HAT), game, 'UnknownCosmeticSlot');
    await viem.assertions.revertWithCustomError(
      equip(HAT_SLOT, HARD_HAT),
      game,
      'CosmeticNotOwned',
    );
    await viem.assertions.revertWithCustomError(equip(HAT_SLOT, 31), game, 'CosmeticNotOwned');
    await viem.assertions.revertWithCustomError(
      equip(VEST_SLOT, BUCKET_HAT),
      game,
      'CosmeticDoesNotFit',
    );
    await viem.assertions.revertWithCustomError(
      equip(STARTER_CAR_PAINT_SLOT, PICKUP_SOLID_PAINT),
      game,
      'CosmeticDoesNotFit',
    );
  });

  void it('empties a slot and leaves the others alone', async function () {
    await equip(HAT_SLOT, 0);
    assert.equal(await shown(HAT_SLOT), 0);
    assert.equal(await shown(PICKUP_PAINT_SLOT), PICKUP_SOLID_PAINT);
    assert.equal(await owns(BUCKET_HAT), true);
  });

  void it('works away from Town and is blocked while the game is paused', async function () {
    await game.write.travel([1, 1], { account: aliceKey.account });
    await networkHelpers.time.increase(60);
    await equip(HAT_SLOT, BUCKET_HAT);
    assert.equal(await shown(HAT_SLOT), BUCKET_HAT);
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(equip(HAT_SLOT, 0), game, 'GamePaused');
    await game.write.unpause({ account: owner.account });
  });
});
