import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BOMB_KIT_SKU,
  cableSku,
  cargoSku,
  detectorSku,
  fuelSku,
  magnetSku,
  permitSku,
  vehicleSku,
} from '@deeppull/game-data';
import { network } from 'hardhat';
import { encodeAbiParameters, zeroHash } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';

void describe('selling and purchases', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const profile = async () => game.read.getPlayer([player]);
  const coins = async (): Promise<bigint> =>
    fhevm.helpers.decryptUint64({ euint64: await game.read.coinsOf([player]), ...asPlayer });
  const sell = (vehicleClass: number) =>
    game.write.sellCargo([vehicleClass], { account: aliceKey.account });

  /** Requests a purchase with the session key and fetches the proof of its success flag. */
  async function request(sku: number, quantity = 1) {
    const hash = await game.write.requestPurchase([sku, quantity], { account: aliceKey.account });
    const [, id, , , okHandle] = await game.read.pendingPurchaseOf([player]);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures(
      {
        ebool: okHandle,
      },
    );
    return { hash, id, okHandle, ok: clearValue, proof: checkSignaturesArgs };
  }

  /** Requests and finalizes a purchase. Anyone may finalize; here a stranger does. */
  async function buy(sku: number, quantity = 1) {
    const { hash, id, ok, proof } = await request(sku, quantity);
    await game.write.finalizePurchase(
      [player, id, proof.abiEncodedCleartexts, proof.decryptionProof],
      { account: stranger.account },
    );
    return { hash, ok };
  }

  void it('sells a cargo: coins and earnings rise, the cargo is cleared, the epoch moves on', async function () {
    await game.write.setCargo([player, 1, 5_000, 250n]);
    await sell(1);
    assert.equal(await coins(), 300n);
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: await game.read.lifetimeEarningsOf([player]),
        ...asPlayer,
      }),
      250n,
    );
    assert.deepEqual(await game.read.cargoOf([player, 1]), [zeroHash, zeroHash]);
    const after = await profile();
    assert.equal(after.cargoEpoch[0], 1);
    assert.equal(after.sales, 1);
  });

  void it('sells an empty cargo for nothing', async function () {
    await sell(1);
    assert.equal(await coins(), 300n);
    assert.equal((await profile()).cargoEpoch[0], 2);
  });

  void it('rejects the cargo of a vehicle the player does not own', async function () {
    await viem.assertions.revertWithCustomError(sell(2), game, 'VehicleNotOwned');
    await viem.assertions.revertWithCustomError(sell(0), game, 'VehicleNotOwned');
    await viem.assertions.revertWithCustomError(sell(5), game, 'VehicleNotOwned');
  });

  void it('keeps selling possible while the game is paused', async function () {
    await game.write.pause({ account: owner.account });
    await sell(1);
    await game.write.unpause({ account: owner.account });
  });

  void it('lets only the wallet decrypt the coins and the earnings after a sale', async function () {
    const handles = [
      await game.read.coinsOf([player]),
      await game.read.lifetimeEarningsOf([player]),
    ];
    for (const reader of [aliceKey, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      for (const euint64 of handles) {
        await assert.rejects(fhevm.helpers.decryptUint64({ euint64, ...asReader }));
      }
    }
  });

  void it('applies an affordable purchase after the proof and takes the price', async function () {
    assert.equal((await buy(magnetSku(1, 2))).ok, true);
    const after = await profile();
    assert.equal(after.magnetLevel[0], 2);
    assert.equal(after.purchases, 1);
    assert.equal(await coins(), 220n);
  });

  void it('changes nothing when the coins do not cover the price', async function () {
    assert.equal((await buy(cableSku(2))).ok, false);
    const after = await profile();
    assert.equal(after.cableLevel, 1);
    assert.equal(after.purchases, 1);
    assert.equal(await coins(), 220n);
  });

  void it('reveals the success flag to everyone and grants it to nobody', async function () {
    const { id, okHandle, proof } = await request(cableSku(2));
    for (const reader of [alice, aliceKey, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(fhevm.helpers.decryptBool({ ebool: okHandle, ...asReader }));
    }
    // The new balance of the request stays with the wallet.
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: await game.read.coinsOf([player]),
        contractAddress: game.address,
        userAddress: aliceKey.account.address,
      }),
    );
    assert.equal(await coins(), 220n);
    await game.write.finalizePurchase([
      player,
      id,
      proof.abiEncodedCleartexts,
      proof.decryptionProof,
    ]);
  });

  void it('rejects a forged cleartext and still accepts the real proof', async function () {
    const { id, ok, proof } = await request(cableSku(2));
    assert.equal(ok, false);
    const forged = encodeAbiParameters([{ type: 'bool' }], [true]);
    await assert.rejects(game.write.finalizePurchase([player, id, forged, proof.decryptionProof]));
    assert.equal((await profile()).cableLevel, 1);
    await game.write.finalizePurchase([
      player,
      id,
      proof.abiEncodedCleartexts,
      proof.decryptionProof,
    ]);
    assert.equal((await profile()).cableLevel, 1);
  });

  void it('finalizes a purchase exactly once', async function () {
    const { id, proof } = await request(magnetSku(1, 3));
    const finalize = () =>
      game.write.finalizePurchase([player, id, proof.abiEncodedCleartexts, proof.decryptionProof]);
    await finalize();
    await viem.assertions.revertWithCustomError(finalize(), game, 'NoSuchPurchase');
    assert.equal((await profile()).magnetLevel[0], 3);
    assert.equal(await coins(), 60n);
  });

  void it('allows one pending purchase per player', async function () {
    const { id, proof } = await request(cableSku(2));
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([cableSku(2), 1], { account: aliceKey.account }),
      game,
      'PurchasePending',
    );
    await game.write.finalizePurchase([
      player,
      id,
      proof.abiEncodedCleartexts,
      proof.decryptionProof,
    ]);
  });

  void it('checks the SKU, the quantity, and the prerequisite before taking coins', async function () {
    await game.write.setCoins([player, 100_000n]);
    const attempt = (sku: number, quantity = 1) =>
      game.write.requestPurchase([sku, quantity], { account: aliceKey.account });

    await viem.assertions.revertWithCustomError(attempt(999), game, 'UnknownSku');
    await viem.assertions.revertWithCustomError(attempt(detectorSku(1)), game, 'SkuNotAvailable');
    await viem.assertions.revertWithCustomError(attempt(cableSku(2), 2), game, 'InvalidQuantity');
    await viem.assertions.revertWithCustomError(attempt(cableSku(2), 0), game, 'InvalidQuantity');
    // In this order: a winch magnet level needs the pickup, the heavy truck needs the pickup,
    // cable level 3 needs level 2, a cargo upgrade and fuel need their vehicle, the rope magnet
    // is at its last level already, and cargo level 3 needs level 2.
    for (const sku of [
      magnetSku(2, 2),
      vehicleSku(3),
      cableSku(3),
      cargoSku(2, 2),
      fuelSku(2),
      magnetSku(1, 3),
      cargoSku(1, 3),
    ]) {
      await viem.assertions.revertWithCustomError(attempt(sku), game, 'PrerequisiteMissing');
    }
    assert.equal(await coins(), 100_000n);
    assert.equal((await game.read.pendingPurchaseOf([player]))[0], false);
  });

  void it('grants a vehicle with its level 1 magnet and a full tank, once', async function () {
    assert.equal((await buy(vehicleSku(2))).ok, true);
    const after = await profile();
    assert.equal(after.magnetLevel[1], 1);
    assert.equal(after.fuel[1], 200);
    assert.equal(await coins(), 99_350n);
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([vehicleSku(2), 1], { account: aliceKey.account }),
      game,
      'PrerequisiteMissing',
    );
  });

  void it('sells fuel up to the free space of the tank and does not count it as a purchase', async function () {
    await game.write.setFuel([player, 2, 50]);
    const purchasesBefore = (await profile()).purchases;
    assert.equal((await buy(fuelSku(2), 150)).ok, true);
    const after = await profile();
    assert.equal(after.fuel[1], 200);
    assert.equal(after.purchases, purchasesBefore);
    assert.equal(await coins(), 99_200n);
    for (const quantity of [0, 1]) {
      await viem.assertions.revertWithCustomError(
        game.write.requestPurchase([fuelSku(2), quantity], { account: aliceKey.account }),
        game,
        'InvalidQuantity',
      );
    }
  });

  void it('sells the cargo of any owned vehicle, each with its own epoch', async function () {
    await game.write.setCargo([player, 2, 20_000, 1_000n]);
    await sell(2);
    assert.equal(await coins(), 100_200n);
    const after = await profile();
    assert.equal(after.cargoEpoch[1], 1);
    assert.equal(after.cargoEpoch[0], 3);
  });

  void it('applies cable, permit, cargo, and kit purchases, each once', async function () {
    for (const sku of [cableSku(2), permitSku(2), cargoSku(1, 2), BOMB_KIT_SKU]) {
      assert.equal((await buy(sku)).ok, true, `SKU ${sku}`);
    }
    const after = await profile();
    assert.equal(after.cableLevel, 2);
    assert.equal(after.lakePermits, 0b0011);
    assert.equal(after.cargoLevel[0], 2);
    assert.equal(after.bombKit, true);
    assert.equal(await coins(), 96_950n);
    for (const sku of [cableSku(2), permitSku(2), cargoSku(1, 2), BOMB_KIT_SKU]) {
      await viem.assertions.revertWithCustomError(
        game.write.requestPurchase([sku, 1], { account: aliceKey.account }),
        game,
        'PrerequisiteMissing',
      );
    }
  });

  void it('does the same FHE work whatever the balance and the cargo hold', async function () {
    const hcuOf = async (hash: `0x${string}`) => {
      const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
      return { globalHCU, maxHCUDepth };
    };

    const paid = await buy(permitSku(3));
    await game.write.setCoins([player, 10n]);
    const refused = await buy(permitSku(4));
    assert.equal(paid.ok, true);
    assert.equal(refused.ok, false);
    assert.deepEqual(await hcuOf(refused.hash), await hcuOf(paid.hash));
    assert.equal(await coins(), 10n);

    await game.write.setCargo([player, 1, 1_000, 7n]);
    const small = await sell(1);
    await game.write.setCargo([player, 1, 14_000, 9_999n]);
    const large = await sell(1);
    assert.deepEqual(await hcuOf(large), await hcuOf(small));
    assert.equal(await coins(), 10_016n);
  });

  void it('finalizes a purchase while the game is paused', async function () {
    const { id, proof } = await request(cableSku(3));
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([cargoSku(1, 3), 1], { account: aliceKey.account }),
      game,
      'GamePaused',
    );
    await game.write.finalizePurchase([
      player,
      id,
      proof.abiEncodedCleartexts,
      proof.decryptionProof,
    ]);
    await game.write.unpause({ account: owner.account });
    assert.equal((await profile()).cableLevel, 3);
  });

  void it('rejects buying and selling away from Town', async function () {
    await game.write.travel([1, 1], { account: aliceKey.account });
    await networkHelpers.time.increase(60);
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([magnetSku(2, 2), 1], { account: aliceKey.account }),
      game,
      'NotInTown',
    );
    await viem.assertions.revertWithCustomError(sell(1), game, 'NotInTown');
  });
});

void describe('the shop at the season end', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const { alice, aliceKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection, { lengthSeconds: 10_000n });
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + DAY], {
    account: alice.account,
  });
  await game.write.setCoins([player, 1_000n]);
  await game.write.setCargo([player, 1, 5_000, 250n]);
  await game.write.requestPurchase([cableSku(2), 1], { account: aliceKey.account });
  await networkHelpers.time.increase(20_000);

  void it('closes selling and new purchases: lifetime earnings are final', async function () {
    const earnings = await game.read.lifetimeEarningsOf([player]);
    await viem.assertions.revertWithCustomError(
      game.write.sellCargo([1], { account: alice.account }),
      game,
      'SeasonEnded',
    );
    await viem.assertions.revertWithCustomError(
      game.write.requestPurchase([cargoSku(1, 2), 1], { account: alice.account }),
      game,
      'SeasonEnded',
    );
    assert.equal(await game.read.lifetimeEarningsOf([player]), earnings);
  });

  void it('still finalizes the purchase that was requested in time', async function () {
    const [, id, , , okHandle] = await game.read.pendingPurchaseOf([player]);
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: okHandle,
    });
    await game.write.finalizePurchase(
      [player, id, checkSignaturesArgs.abiEncodedCleartexts, checkSignaturesArgs.decryptionProof],
      { account: stranger.account },
    );
    assert.equal((await game.read.getPlayer([player])).cableLevel, 2);
  });
});
