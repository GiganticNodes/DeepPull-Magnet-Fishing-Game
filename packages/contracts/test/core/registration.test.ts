import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { parseEther, zeroAddress } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';

void describe('registration and session keys', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const publicClient = await viem.getPublicClient();
  const { alice, bob, carol, aliceKey, bobKey, spareKey, stranger } =
    await namedWallets(connection);
  const { game } = await deployGame(connection);

  const inAWeek = async (): Promise<bigint> => (await latestTime(connection)) + 7n * DAY;
  const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

  void it('creates the starting profile of PRD 8.1', async function () {
    await game.write.register([aliceKey.account.address, await inAWeek()], {
      account: alice.account,
    });
    const player = await game.read.getPlayer([alice.account.address]);
    assert.equal(player.registered, true);
    assert.equal(player.location, 0);
    assert.equal(player.vehicleClass, 1);
    assert.equal(player.cableLevel, 1);
    // No lake permits exist: every location is open from the start (ADR 0014).
    assert.equal('lakePermits' in player, false);
    assert.deepEqual([...player.magnetLevel], [1, 0, 0, 0]);
    assert.deepEqual([...player.cargoLevel], [1, 1, 1, 1]);
    assert.deepEqual([...player.fuel], [0, 0, 0, 0]);
    assert.ok(sameAddress(player.sessionKey, aliceKey.account.address));
    assert.equal(await game.read.playerCount(), 1n);
    assert.ok(sameAddress(await game.read.playerAt([0n]), alice.account.address));
  });

  void it('gives the wallet 50 coins that it can decrypt', async function () {
    const coins = await fhevm.helpers.decryptUint64({
      euint64: await game.read.coinsOf([alice.account.address]),
      contractAddress: game.address,
      userAddress: alice.account.address,
    });
    assert.equal(coins, 50n);
  });

  void it('lets neither the session key nor another account decrypt the coins', async function () {
    const handle = await game.read.coinsOf([alice.account.address]);
    for (const reader of [aliceKey, bob]) {
      await assert.rejects(
        fhevm.helpers.decryptUint64({
          euint64: handle,
          contractAddress: game.address,
          userAddress: reader.account.address,
        }),
      );
    }
  });

  void it('forwards the attached ETH to the session key', async function () {
    const before = await publicClient.getBalance({ address: bobKey.account.address });
    await game.write.register([bobKey.account.address, await inAWeek()], {
      account: bob.account,
      value: parseEther('1'),
    });
    const after = await publicClient.getBalance({ address: bobKey.account.address });
    assert.equal(after - before, parseEther('1'));
    assert.equal(await publicClient.getBalance({ address: game.address }), 0n);
  });

  void it('rejects a second registration of the same wallet', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.register([spareKey.account.address, await inAWeek()], { account: alice.account }),
      game,
      'AlreadyRegistered',
    );
  });

  void it('rejects registration from an address that is a session key', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.register([spareKey.account.address, await inAWeek()], {
        account: aliceKey.account,
      }),
      game,
      'InvalidSessionKey',
    );
  });

  void it('rejects a session key that is the wallet, a player, or the key of another player', async function () {
    for (const key of [carol.account.address, alice.account.address, bobKey.account.address]) {
      await viem.assertions.revertWithCustomError(
        game.write.register([key, await inAWeek()], { account: carol.account }),
        game,
        'InvalidSessionKey',
      );
    }
  });

  void it('rejects a session expiry in the past or more than 30 days ahead', async function () {
    const now = await latestTime(connection);
    for (const expiry of [now, now + 31n * DAY]) {
      await viem.assertions.revertWithCustomError(
        game.write.register([spareKey.account.address, expiry], { account: carol.account }),
        game,
        'InvalidSessionExpiry',
      );
    }
  });

  void it('lets the session key act for its wallet', async function () {
    await game.write.travel([1, 1], { account: aliceKey.account });
    const player = await game.read.getPlayer([alice.account.address]);
    assert.equal(player.location, 1);
  });

  void it('rejects an account that is neither a player nor a session key', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.travel([1, 1], { account: stranger.account }),
      game,
      'NotAPlayer',
    );
  });

  void it('accepts setSession from the wallet only', async function () {
    await viem.assertions.revertWithCustomError(
      game.write.setSession([spareKey.account.address, await inAWeek()], {
        account: aliceKey.account,
      }),
      game,
      'WalletOnly',
    );
  });

  void it('replaces the session key: the old key stops working and the new one works', async function () {
    await game.write.setSession([spareKey.account.address, await inAWeek()], {
      account: alice.account,
    });
    await networkHelpers.time.increase(3_600);
    await viem.assertions.revertWithCustomError(
      game.write.travel([0, 1], { account: aliceKey.account }),
      game,
      'NotAPlayer',
    );
    await game.write.travel([0, 1], { account: spareKey.account });
    assert.equal((await game.read.getPlayer([alice.account.address])).location, 0);
  });

  void it('stops a session key once it expired', async function () {
    await networkHelpers.time.increase(Number(8n * DAY));
    await viem.assertions.revertWithCustomError(
      game.write.travel([1, 1], { account: spareKey.account }),
      game,
      'NotAPlayer',
    );
    // The wallet itself keeps working.
    await game.write.travel([1, 1], { account: alice.account });
  });

  void it('revokes the session key with the zero address', async function () {
    await game.write.setSession([bobKey.account.address, await inAWeek()], {
      account: bob.account,
    });
    await game.write.setSession([zeroAddress, 0n], { account: bob.account });
    assert.equal((await game.read.getPlayer([bob.account.address])).sessionKey, zeroAddress);
    await viem.assertions.revertWithCustomError(
      game.write.travel([1, 1], { account: bobKey.account }),
      game,
      'NotAPlayer',
    );
  });
});

void describe('registration limits', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const {
    alice,
    bob,
    carol,
    aliceKey: keyA,
    bobKey: keyB,
    spareKey: keyC,
  } = await namedWallets(connection);
  const inAWeek = async (): Promise<bigint> => (await latestTime(connection)) + 7n * DAY;

  void it('rejects a season that does not end after it starts', async function () {
    await assert.rejects(
      deployGame(connection, { lengthSeconds: 0n, initTables: false }),
      /InvalidSeason/,
    );
  });

  void it('rejects registration until all 16 lake tables are initialized', async function () {
    const { game } = await deployGame(connection, { initTables: false });
    assert.equal(await game.read.tablesReady(), false);
    await viem.assertions.revertWithCustomError(
      game.write.register([keyA.account.address, await inAWeek()], { account: alice.account }),
      game,
      'TablesNotReady',
    );
  });

  void it('rejects registration once the player cap is reached', async function () {
    const { game } = await deployGame(connection, { playerCap: 2 });
    await game.write.register([keyA.account.address, await inAWeek()], { account: alice.account });
    await game.write.register([keyB.account.address, await inAWeek()], { account: bob.account });
    await viem.assertions.revertWithCustomError(
      game.write.register([keyC.account.address, await inAWeek()], { account: carol.account }),
      game,
      'PlayerCapReached',
    );
  });

  void it('rejects registration after the season ended', async function () {
    const { game } = await deployGame(connection, { lengthSeconds: 10_000n });
    await networkHelpers.time.increase(20_000);
    await viem.assertions.revertWithCustomError(
      game.write.register([keyA.account.address, await inAWeek()], { account: alice.account }),
      game,
      'SeasonEnded',
    );
  });
});

void describe('pause', async function () {
  const connection = await network.create();
  const { viem } = connection;
  const { owner, alice, aliceKey } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });

  void it('lets only the owner pause', async function () {
    await assert.rejects(game.write.pause({ account: alice.account }));
  });

  void it('blocks new gameplay actions while paused and allows them again after', async function () {
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(
      game.write.travel([1, 1], { account: alice.account }),
      game,
      'GamePaused',
    );
    await game.write.unpause({ account: owner.account });
    await game.write.travel([1, 1], { account: alice.account });
    assert.equal((await game.read.getPlayer([alice.account.address])).location, 1);
  });
});
