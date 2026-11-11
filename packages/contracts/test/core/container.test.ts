import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CONTENT_VARIANTS,
  TREASURE_MAP_CODE,
  containerTableByCode,
  containerTables,
  containerTierForRoll,
  contentByCode,
  contentCode,
  contentValue,
  type ContentVariant,
} from '@deeppull/game-data';
import { network } from 'hardhat';
import { zeroHash } from 'viem';

import { DAY, deployGame, latestTime, namedWallets } from '../helpers/game.ts';
import { POND_SHORE_CODE, wordOfCode } from '../helpers/lakebed.ts';

const VAULT_SAFE = 57;

function variantAt(index: number): ContentVariant {
  const variant = CONTENT_VARIANTS[index % CONTENT_VARIANTS.length];
  assert.ok(variant !== undefined);
  return variant;
}

void describe('containers', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const { owner, alice, aliceKey, stranger } = await namedWallets(connection);
  const { game } = await deployGame(connection);
  const player = alice.account.address;
  await game.write.register([aliceKey.account.address, (await latestTime(connection)) + 7n * DAY], {
    account: alice.account,
  });

  const asPlayer = { contractAddress: game.address, userAddress: player };
  const lastRecord = async () => {
    const recordId = (await game.read.recordCount([player])) - 1n;
    return { recordId, record: await game.read.getRecord([player, recordId]) };
  };
  /** Appends a cast record that carries `word` as its outcome and returns its id. */
  const push = async (word: bigint): Promise<bigint> => {
    await game.write.pushRecord([player, 1, word]);
    return (await lastRecord()).recordId;
  };
  const cargoValue = async (): Promise<bigint> => {
    const [, value] = await game.read.cargoOf([player, 1]);
    return value === zeroHash ? 0n : fhevm.helpers.decryptUint64({ euint64: value, ...asPlayer });
  };
  const maps = async (): Promise<number> => {
    const handle = await game.read.mapCountOf([player]);
    return handle === zeroHash ? 0 : fhevm.helpers.decryptUint8({ euint8: handle, ...asPlayer });
  };
  const contentOf = async (handle: `0x${string}`): Promise<number> =>
    fhevm.cleartextDb.readUint16({ euint16: handle });

  void it('maps the tier roll and the variant of every container to its content', async function () {
    let expectedValue = 0n;
    let expectedMaps = 0;
    for (const [tableIndex, table] of containerTables().entries()) {
      // Both ends of the roll range and both sides of every threshold inside it.
      const rolls = new Set([0, 255]);
      for (const threshold of table.thresholds) {
        if (threshold > 0 && threshold < 256) rolls.add(threshold - 1).add(threshold);
      }
      const word = wordOfCode(table.code);
      for (const [rollIndex, tierRoll] of [...rolls].sort((a, b) => a - b).entries()) {
        const variant = variantAt(tableIndex + rollIndex);
        await game.write.pushAndOpen([player, 1, word, tierRoll, variant]);
        const { record } = await lastRecord();
        const expected = contentCode(containerTierForRoll(table, tierRoll), variant);
        assert.equal(
          await contentOf(record.contentCode),
          expected,
          `container ${table.code}, tier roll ${tierRoll}, variant ${variant}`,
        );
        assert.equal(record.opened, true);
        if (expected === TREASURE_MAP_CODE) expectedMaps += 1;
        else expectedValue += BigInt(contentValue(expected));
      }
    }
    assert.equal(await cargoValue(), expectedValue);
    assert.equal(await maps(), expectedMaps);
  });

  void it('adds a Torn Treasure Map to the counter and no coins to the cargo', async function () {
    const valueBefore = await cargoValue();
    const mapsBefore = await maps();
    // The Rare tier of the Vault Safe starts at its third threshold; variant 3 is the map.
    const [, , rareFrom] = containerTableByCode(VAULT_SAFE).thresholds;
    await game.write.pushAndOpen([player, 1, wordOfCode(VAULT_SAFE), rareFrom, 3]);
    assert.equal(await contentOf((await lastRecord()).record.contentCode), TREASURE_MAP_CODE);
    assert.equal(await cargoValue(), valueBefore);
    assert.equal(await maps(), mapsBefore + 1);
  });

  void it('opens a container with rolls nobody chose', async function () {
    const thresholds: readonly number[] = containerTableByCode(VAULT_SAFE).thresholds;
    for (let opening = 0; opening < 4; opening += 1) {
      const valueBefore = await cargoValue();
      const mapsBefore = await maps();
      const recordId = await push(wordOfCode(VAULT_SAFE));
      await game.write.openContainer([recordId], { account: aliceKey.account });

      const code = await fhevm.helpers.decryptUint16({
        euint16: (await game.read.getRecord([player, recordId])).contentCode,
        ...asPlayer,
      });
      const content = contentByCode(code);
      // The tier must be one the Vault Safe can hold: it never holds Junk.
      const tierWeight = (thresholds[content.tier] ?? 256) - (thresholds[content.tier - 1] ?? 0);
      assert.ok(tierWeight > 0, `content ${code} is not in a Vault Safe`);
      assert.equal(await cargoValue(), valueBefore + BigInt(contentValue(code)));
      assert.equal(await maps(), mapsBefore + (code === TREASURE_MAP_CODE ? 1 : 0));
    }
  });

  void it('produces nothing for a catch that is no container and for a record without an outcome', async function () {
    const valueBefore = await cargoValue();
    const mapsBefore = await maps();
    for (const word of [wordOfCode(POND_SHORE_CODE.bottleCaps), wordOfCode(58), 0n]) {
      const recordId = await push(word);
      await game.write.openContainer([recordId], { account: aliceKey.account });
      const record = await game.read.getRecord([player, recordId]);
      assert.equal(record.opened, true);
      assert.equal(await contentOf(record.contentCode), 0);
    }
    assert.equal(await cargoValue(), valueBefore);
    assert.equal(await maps(), mapsBefore);
  });

  void it('lets only the wallet decrypt the content code and the map counter', async function () {
    const { record } = await lastRecord();
    const mapHandle = await game.read.mapCountOf([player]);
    for (const reader of [aliceKey, stranger]) {
      const asReader = { contractAddress: game.address, userAddress: reader.account.address };
      await assert.rejects(
        fhevm.helpers.decryptUint16({ euint16: record.contentCode, ...asReader }),
      );
      await assert.rejects(fhevm.helpers.decryptUint8({ euint8: mapHandle, ...asReader }));
    }
    assert.equal(
      await fhevm.helpers.decryptUint16({ euint16: record.contentCode, ...asPlayer }),
      0,
    );
  });

  void it('does the same FHE work whatever the record holds', async function () {
    const measured: { globalHCU: number; maxHCUDepth: number }[] = [];
    for (const word of [wordOfCode(VAULT_SAFE), wordOfCode(POND_SHORE_CODE.bottleCaps), 0n]) {
      const recordId = await push(word);
      const hash = await game.write.openContainer([recordId], { account: aliceKey.account });
      const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
      measured.push({ globalHCU, maxHCUDepth });
    }
    const [first] = measured;
    assert.ok(first);
    for (const other of measured) assert.deepEqual(other, first);
    // PRD 12.7: below 30% of both limits.
    assert.ok(first.globalHCU < 6_000_000, `total HCU ${first.globalHCU}`);
    assert.ok(first.maxHCUDepth < 1_500_000, `HCU depth ${first.maxHCUDepth}`);
  });

  void it('opens a record once, only while it is in the cargo, and only for its player', async function () {
    const recordId = await push(wordOfCode(VAULT_SAFE));
    const open = (id: bigint, account = aliceKey.account) =>
      game.write.openContainer([id], { account });

    await viem.assertions.revertWithCustomError(
      open(recordId, stranger.account),
      game,
      'NotAPlayer',
    );
    await viem.assertions.revertWithCustomError(open(recordId + 1n), game, 'UnknownRecord');
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(open(recordId), game, 'GamePaused');
    await game.write.unpause({ account: owner.account });

    await viem.assertions.emitWithArgs(open(recordId), game, 'ContainerOpened', [
      alice.account.address,
      recordId,
    ]);
    await viem.assertions.revertWithCustomError(open(recordId), game, 'AlreadyOpened');

    // A sale moves the cargo epoch on: what was in the hold is gone.
    const unopened = await push(wordOfCode(VAULT_SAFE));
    await game.write.sellCargo([1], { account: aliceKey.account });
    await viem.assertions.revertWithCustomError(open(unopened), game, 'RecordSold');
  });
});
