import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DIRECT_ITEMS, TIER, TIERS, museumEntryPoints } from '@deeppull/game-data';
import { network } from 'hardhat';
import { encodeAbiParameters } from 'viem';

import {
  DAY,
  deployGame,
  latestTime,
  namedWallets,
  publicProof,
  type Wallet,
} from '../helpers/game.ts';
import { wordOfCode } from '../helpers/lakebed.ts';

const BOTTLE_CAPS = 1;
const TIN_COIN_BOX = 49;
const VAULT_SAFE = 57;
const OLD_GRENADE = 58;
const ROYAL_CROWN = 121;

void describe('museum registry', async function () {
  const connection = await network.create();
  const { viem, networkHelpers } = connection;
  const { owner, alice, aliceKey, bob, bobKey, stranger } = await namedWallets(connection);

  // Start on a day whose first mission is the museum mission (id 5).
  let firstDay = (await latestTime(connection)) / DAY + 1n;
  while (firstDay % 6n !== 5n) firstDay += 1n;
  await networkHelpers.time.increaseTo(firstDay * DAY + 60n);

  const { game } = await deployGame(connection);
  const player = alice.account.address;
  const expiry = (await latestTime(connection)) + 7n * DAY;
  await game.write.register([aliceKey.account.address, expiry], { account: alice.account });
  await game.write.register([bobKey.account.address, expiry], { account: bob.account });

  /** Appends a cast record that carries the outcome word of `code` and returns its id. */
  const push = async (code: number, of = player): Promise<bigint> => {
    await game.write.pushRecord([of, 1, code === 0 ? 0n : wordOfCode(code)]);
    return (await game.read.recordCount([of])) - 1n;
  };
  /** The handles the proof of a requested reveal covers, in the order the contract uses. */
  const revealedHandles = async (of: `0x${string}`, recordId: bigint) => {
    const record = await game.read.getRecord([of, recordId]);
    return record.exhibitState === 2 ? [record.outcome, record.contentCode] : [record.outcome];
  };
  /** Finalizes a requested reveal. Anyone may do that; here a stranger does. */
  const finalize = async (of: `0x${string}`, recordId: bigint) => {
    const { cleartexts, proof } = await publicProof(
      connection,
      await revealedHandles(of, recordId),
    );
    return game.write.finalizeExhibit([of, recordId, cleartexts, proof], {
      account: stranger.account,
    });
  };
  /** Both steps of a registration, requested by the player's session key. */
  const register = async (recordId: bigint, of: Wallet = alice, key: Wallet = aliceKey) => {
    await game.write.exhibit([recordId], { account: key.account });
    return finalize(of.account.address, recordId);
  };
  const museum = async (of = player) => game.read.museumOf([of]);

  void it('keeps the outcome of a record private until its player asks for the reveal', async function () {
    const recordId = await push(BOTTLE_CAPS);
    const { outcome } = await game.read.getRecord([player, recordId]);
    // No proof exists for a handle that is not public, and the contract accepts none.
    await assert.rejects(publicProof(connection, [outcome]));
    await viem.assertions.revertWithCustomError(
      game.write.finalizeExhibit([player, recordId, '0x', '0x']),
      game,
      'ExhibitNotRequested',
    );
    await viem.assertions.revertWithCustomError(
      game.write.exhibit([recordId], { account: stranger.account }),
      game,
      'NotAPlayer',
    );
    await viem.assertions.revertWithCustomError(
      game.write.exhibit([recordId + 1n], { account: aliceKey.account }),
      game,
      'UnknownRecord',
    );
  });

  void it('registers a direct item with the points of its tier, doubled for the first discovery', async function () {
    const recordId = 0n;
    await viem.assertions.emitWithArgs(
      game.write.exhibit([recordId], { account: aliceKey.account }),
      game,
      'ExhibitRequested',
      [alice.account.address, recordId],
    );
    assert.equal((await game.read.getRecord([player, recordId])).exhibitState, 1);
    await viem.assertions.emitWithArgs(finalize(player, recordId), game, 'Exhibited', [
      alice.account.address,
      recordId,
      BOTTLE_CAPS,
      0,
      2,
      true,
    ]);

    const collection = await museum();
    assert.equal(collection.itemMask, 1n << BigInt(BOTTLE_CAPS));
    assert.equal(collection.points, 2);
    assert.equal(collection.pointsReachedAt, await latestTime(connection));
    assert.equal(
      (await game.read.firstFinderOf([BOTTLE_CAPS])).toLowerCase(),
      player.toLowerCase(),
    );
    assert.equal((await game.read.getRecord([player, recordId])).exhibitState, 3);
    assert.equal((await game.read.getPlayer([player])).exhibits, 1);
  });

  void it('completes the museum mission of the day', async function () {
    const day = Number(firstDay);
    await game.write.claimMission([day, 0], { account: aliceKey.account });
    assert.equal(await game.read.missionClaimedOf([player, day]), 0b001);
  });

  void it('counts a code once per player and the first discovery once per season', async function () {
    const reachedAt = (await museum()).pointsReachedAt;
    const second = await push(BOTTLE_CAPS);
    await game.write.exhibit([second], { account: aliceKey.account });
    await viem.assertions.emitWithArgs(finalize(player, second), game, 'Exhibited', [
      alice.account.address,
      second,
      BOTTLE_CAPS,
      0,
      0,
      false,
    ]);
    assert.equal((await museum()).points, 2);
    assert.equal((await museum()).pointsReachedAt, reachedAt);
    // The catch was real, so it still counts as an exhibit.
    assert.equal((await game.read.getPlayer([player])).exhibits, 2);

    // Bob registers the same item: his own collection grows, the plaque stays with Alice.
    const bobRecord = await push(BOTTLE_CAPS, bob.account.address);
    await register(bobRecord, bob, bobKey);
    assert.equal((await museum(bob.account.address)).points, 1);
    assert.equal(
      (await game.read.firstFinderOf([BOTTLE_CAPS])).toLowerCase(),
      player.toLowerCase(),
    );
  });

  void it('registers an opened container together with its content', async function () {
    // A Vault Safe opened with the highest tier roll holds a Legendary content.
    await game.write.pushAndOpen([player, 1, wordOfCode(VAULT_SAFE), 255, 0]);
    const recordId = (await game.read.recordCount([player])) - 1n;
    await game.write.exhibit([recordId], { account: aliceKey.account });
    assert.equal((await game.read.getRecord([player, recordId])).exhibitState, 2);

    const before = (await museum()).points;
    const expected = 2 * museumEntryPoints(VAULT_SAFE) + 2 * museumEntryPoints(ROYAL_CROWN);
    await viem.assertions.emitWithArgs(finalize(player, recordId), game, 'Exhibited', [
      alice.account.address,
      recordId,
      VAULT_SAFE,
      ROYAL_CROWN,
      expected,
      true,
    ]);
    const collection = await museum();
    assert.equal(collection.points, before + expected);
    assert.equal(collection.contentMask, 1 << (ROYAL_CROWN - 101));
    assert.equal(
      (await game.read.firstFinderOf([ROYAL_CROWN])).toLowerCase(),
      player.toLowerCase(),
    );
  });

  void it('fixes what a reveal covers when it is requested', async function () {
    const recordId = await push(TIN_COIN_BOX);
    await game.write.exhibit([recordId], { account: aliceKey.account });
    // The container is opened between the request and the finalization.
    await game.write.openContainer([recordId], { account: aliceKey.account });
    assert.equal((await game.read.getRecord([player, recordId])).exhibitState, 1);

    const before = (await museum()).points;
    await finalize(player, recordId);
    const collection = await museum();
    assert.equal(collection.points, before + 2 * museumEntryPoints(TIN_COIN_BOX));
    assert.equal(collection.contentMask, 1 << (ROYAL_CROWN - 101));
    await viem.assertions.revertWithCustomError(
      game.write.exhibit([recordId], { account: aliceKey.account }),
      game,
      'AlreadyExhibited',
    );
  });

  void it('registers a hazard, and nothing for a record without an outcome', async function () {
    const before = (await museum()).points;
    await register(await push(OLD_GRENADE));
    assert.equal((await museum()).points, before + 2 * museumEntryPoints(OLD_GRENADE));

    const exhibits = (await game.read.getPlayer([player])).exhibits;
    const emptyRecord = await push(0);
    await game.write.exhibit([emptyRecord], { account: aliceKey.account });
    await viem.assertions.emitWithArgs(finalize(player, emptyRecord), game, 'Exhibited', [
      alice.account.address,
      emptyRecord,
      0,
      0,
      0,
      false,
    ]);
    assert.equal((await museum()).points, before + 2 * museumEntryPoints(OLD_GRENADE));
    assert.equal((await game.read.getPlayer([player])).exhibits, exhibits);
    assert.equal((await game.read.getRecord([player, emptyRecord])).exhibitState, 3);
  });

  void it('pays the set bonus with the last direct item of a tier', async function () {
    const junk = DIRECT_ITEMS.filter(
      (item) => item.tier === TIER.junk && item.code !== BOTTLE_CAPS,
    );
    const before = (await museum()).points;
    for (const item of junk) await register(await push(item.code));
    // Every new code is a first discovery; the last one completes the Junk set.
    const junkPoints = TIERS[TIER.junk].museumPoints;
    assert.equal(
      (await museum()).points,
      before + junk.length * 2 * junkPoints + TIERS[TIER.junk].setBonus,
    );
  });

  void it('rejects a forged cleartext and finalizes a reveal once', async function () {
    const recordId = await push(BOTTLE_CAPS, bob.account.address);
    await game.write.exhibit([recordId], { account: bobKey.account });
    const handles = await revealedHandles(bob.account.address, recordId);
    const { cleartexts, proof } = await publicProof(connection, handles);

    // The proof is for Bottle Caps; the forged cleartext claims a Vault Safe.
    const forged = encodeAbiParameters([{ type: 'uint64' }], [wordOfCode(VAULT_SAFE)]);
    await assert.rejects(
      game.write.finalizeExhibit([bob.account.address, recordId, forged, proof]),
    );
    assert.equal((await museum(bob.account.address)).points, 1);

    await game.write.finalizeExhibit([bob.account.address, recordId, cleartexts, proof]);
    await viem.assertions.revertWithCustomError(
      game.write.finalizeExhibit([bob.account.address, recordId, cleartexts, proof]),
      game,
      'ExhibitNotRequested',
    );
  });

  void it('is requested while the game runs and finalized at any time', async function () {
    const recordId = await push(TIN_COIN_BOX, bob.account.address);
    await game.write.pause({ account: owner.account });
    await viem.assertions.revertWithCustomError(
      game.write.exhibit([recordId], { account: bobKey.account }),
      game,
      'GamePaused',
    );
    await game.write.unpause({ account: owner.account });
    await game.write.exhibit([recordId], { account: bobKey.account });
    await game.write.pause({ account: owner.account });
    await finalize(bob.account.address, recordId);
    await game.write.unpause({ account: owner.account });
    assert.equal((await museum(bob.account.address)).points, 1 + museumEntryPoints(TIN_COIN_BOX));
  });

  void it('still works after the cargo was sold and after the season ended', async function () {
    const recordId = await push(OLD_GRENADE, bob.account.address);
    await game.write.sellCargo([1], { account: bobKey.account });
    await networkHelpers.time.increase(Number(31n * DAY));
    // The session key has expired by now: the wallet asks.
    await game.write.exhibit([recordId], { account: bob.account });
    await finalize(bob.account.address, recordId);
    assert.equal(
      (await museum(bob.account.address)).points,
      1 + museumEntryPoints(TIN_COIN_BOX) + museumEntryPoints(OLD_GRENADE),
    );
  });
});
