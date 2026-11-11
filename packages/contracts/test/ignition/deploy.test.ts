import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

import DeepPullGameModule from '../../ignition/modules/DeepPullGame.ts';
import { DAY, latestTime, namedWallets } from '../helpers/game.ts';

void describe('season deployment module', async function () {
  const connection = await network.create();
  const { fhevm, ignition } = connection;
  const { alice, aliceKey } = await namedWallets(connection);

  void it('deploys a season that is ready for its first player', async function () {
    const seasonStart = await latestTime(connection);
    const seasonEnd = seasonStart + 30n * DAY;
    const { game } = await ignition.deploy(DeepPullGameModule, {
      parameters: { DeepPullGame: { seasonStart, seasonEnd, playerCap: 32 } },
    });

    assert.deepEqual(await game.read.season(), [seasonStart, seasonEnd, 32, false]);
    assert.equal(await game.read.tablesReady(), true);

    const player = alice.account.address;
    await game.write.register([aliceKey.account.address, seasonStart + 7n * DAY], {
      account: alice.account,
    });
    assert.equal(await game.read.playerCount(), 1n);
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: await game.read.coinsOf([player]),
        contractAddress: game.address,
        userAddress: player,
      }),
      50n,
    );
    await game.write.travel([1, 1], { account: aliceKey.account });
  });
});
