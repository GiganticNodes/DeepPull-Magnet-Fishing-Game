import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  BEGINNER_LUCK_CASTS,
  containerTableByCode,
  containerTierForRoll,
  cosmeticSku,
  detectorSku,
  fuelUnits,
  getLakeTable,
  LAKE_IDS,
  magnetSku,
  MAIN_PROGRESSION,
  SELL_ITEMS_BATCH_MAX,
  TABLE_SLOTS,
  type TierIndex,
} from '@deeppull/game-data';
import { network } from 'hardhat';
import { parseEther } from 'viem';

import {
  budgetViolations,
  maxGas,
  renderGasReport,
  renderHcuReport,
  RULES,
  type BudgetReport,
  type BudgetRow,
  type BudgetRule,
  type ContractSize,
  type Sample,
} from '../helpers/budget-report.ts';
import {
  CAST_LOGIC_LIBRARY,
  CONTAINER_LOGIC_LIBRARY,
  DAY,
  deployGame,
  LAKEBED_LOGIC_LIBRARY,
  latestTime,
  MUSEUM_LOGIC_LIBRARY,
  namedWallets,
  PLAYER_LOGIC_LIBRARY,
  publicProof,
  purchase as buy,
  REVEAL_LOGIC_LIBRARY,
  SHOP_LOGIC_LIBRARY,
  TOWN_LOGIC_LIBRARY,
} from '../helpers/game.ts';
import {
  anchorOf,
  castUntil,
  entryOf,
  POND_SHORE_CODE as CODE,
  wordOfCode,
} from '../helpers/lakebed.ts';
import { LAKE_TABLES_LIBRARY } from '../helpers/tables.ts';

const VAULT_SAFE = 57;

/** A tier roll that opens the Vault Safe to `tier`. */
function tierRollFor(tier: TierIndex): number {
  const table = containerTableByCode(VAULT_SAFE);
  for (let roll = 0; roll < 256; roll += 1) {
    if (containerTierForRoll(table, roll) === tier) return roll;
  }
  throw new Error(`The Vault Safe never opens to tier ${tier}.`);
}

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..', '..');
const HCU_FILE = path.join(PACKAGE_ROOT, 'HCU.md');
const GAS_FILE = path.join(PACKAGE_ROOT, 'GAS.md');

/**
 * `pnpm test:budget` rewrites `HCU.md` and `GAS.md`. Every other run measures, checks the
 * budgets, and checks that `HCU.md` is up to date, without touching a file. pnpm puts the name of
 * the running script into `npm_lifecycle_event`.
 */
const WRITE_REPORTS = process.env.npm_lifecycle_event === 'test:budget';

/** Medians of a full progression in `tools/economy-sim` (PRD section 21, item 8). */
const PROGRESSION = { casts: 369, containerOpenings: 60, roundTrips: 25 } as const;

/** The rows of both reports, in the order they are printed. */
const ROWS = [
  { id: 'initSmallest', fn: 'initLakeZone', rule: RULES.setup },
  { id: 'initLargest', fn: 'initLakeZone', rule: RULES.setup },
  { id: 'register', fn: 'register', rule: RULES.constant },
  { id: 'setSession', fn: 'setSession', rule: RULES.none },
  { id: 'travel', fn: 'travel', rule: RULES.none },
  { id: 'travelFueled', fn: 'travel', rule: RULES.none },
  { id: 'towToTown', fn: 'towToTown', rule: RULES.constant },
  { id: 'castBeginner', fn: 'cast', rule: RULES.half },
  { id: 'castUntouched', fn: 'cast', rule: RULES.half },
  { id: 'castTouched', fn: 'cast', rule: RULES.half },
  { id: 'openContainer', fn: 'openContainer', rule: RULES.container },
  { id: 'sellLoaded', fn: 'sellCargo', rule: RULES.constant },
  { id: 'sellEmpty', fn: 'sellCargo', rule: RULES.constant },
  { id: 'sellItemClosed', fn: 'sellItems', rule: RULES.half },
  { id: 'sellItemOpened', fn: 'sellItems', rule: RULES.half },
  { id: 'sellItemsClosed', fn: 'sellItems', rule: RULES.half },
  { id: 'sellItemsOpened', fn: 'sellItems', rule: RULES.half },
  { id: 'requestPurchase', fn: 'requestPurchase', rule: RULES.constant },
  { id: 'finalizeApplied', fn: 'finalizePurchase', rule: RULES.none },
  { id: 'finalizeRefused', fn: 'finalizePurchase', rule: RULES.none },
  { id: 'scanSmallNew', fn: 'scan', rule: RULES.scanSmall },
  { id: 'scanSmall', fn: 'scan', rule: RULES.scanSmall },
  { id: 'scanLargeNew', fn: 'scan', rule: RULES.half },
  { id: 'scanLarge', fn: 'scan', rule: RULES.half },
  { id: 'useTreasureMap', fn: 'useTreasureMap', rule: RULES.treasureMap },
  { id: 'claimMission', fn: 'claimMission', rule: RULES.constant },
  { id: 'equipCosmetic', fn: 'equipCosmetic', rule: RULES.none },
  { id: 'exhibit', fn: 'exhibit', rule: RULES.none },
  { id: 'finalizeExhibit', fn: 'finalizeExhibit', rule: RULES.none },
  { id: 'revealScores', fn: 'revealScores', rule: RULES.none },
  { id: 'publishScores', fn: 'publishScores', rule: RULES.none },
  { id: 'revealRecords', fn: 'revealRecords', rule: RULES.none },
  { id: 'verifyRecord', fn: 'verifyRecord', rule: RULES.none },
] as const satisfies readonly { id: string; fn: string; rule: BudgetRule }[];

type RowId = (typeof ROWS)[number]['id'];

/** What `viem.sendDeploymentTransaction` returns, as far as the size measurement needs it. */
interface Deployment {
  readonly contract: { readonly address: `0x${string}` };
  readonly deploymentTransaction: { readonly hash: `0x${string}` };
}

async function pinnedVersions(): Promise<BudgetReport['versions']> {
  const manifest = JSON.parse(
    await readFile(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
  ) as Record<'dependencies' | 'devDependencies', Record<string, string>>;
  const pin = (name: string): string => {
    const version = manifest.dependencies[name] ?? manifest.devDependencies[name];
    assert.ok(version, `${name} is not a dependency of the contracts package`);
    return version;
  };
  return {
    hardhat: pin('hardhat'),
    plugin: pin('@fhevm/hardhat-plugin-v3'),
    solidity: pin('@fhevm/solidity'),
  };
}

void describe('HCU and gas budgets', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const publicClient = await viem.getPublicClient();
  const { alice, aliceKey, bob, bobKey, spareKey, stranger } = await namedWallets(connection);

  // All measurements but the reveal happen on one day, which posts the purchase mission (id 4)
  // at position 2.
  let firstDay = (await latestTime(connection)) / DAY + 1n;
  while (firstDay % 6n !== 0n) firstDay += 1n;
  await networkHelpers.time.increaseTo(firstDay * DAY + 60n);
  const day = Number(firstDay);

  // The harness is the game plus setters, so its functions run the code of the game.
  const { game } = await deployGame(connection, { initTables: false });
  const player = alice.account.address;
  const rival = bob.account.address;
  const asKey = { account: aliceKey.account };

  const measured = new Map<RowId, { state: string; samples: Sample[] }>();
  const contracts: ContractSize[] = [];
  let tableSetupGas = 0n;

  const sample = async (hash: `0x${string}`): Promise<Sample> => {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
    return { gas: receipt.gasUsed, hcu: globalHCU, depth: maxHCUDepth };
  };
  const record = (id: RowId, state: string, ...samples: Sample[]): void => {
    measured.set(id, { state, samples });
  };
  const arrive = async (): Promise<void> => {
    await networkHelpers.time.increaseTo((await game.read.getPlayer([player])).arrivalTime);
  };

  void it('measures the contracts of a season', async function () {
    const deployed = async (name: string, deployment: Deployment): Promise<`0x${string}`> => {
      const { address } = deployment.contract;
      const receipt = await publicClient.getTransactionReceipt({
        hash: deployment.deploymentTransaction.hash,
      });
      const code = await publicClient.getCode({ address });
      assert.ok(code, `${name} has no code`);
      contracts.push({ name, bytes: (code.length - 2) / 2, gas: receipt.gasUsed });
      return address;
    };

    const lakeTables = await deployed(
      'LakeTables',
      await viem.sendDeploymentTransaction('LakeTables'),
    );
    const playerLogic = await deployed(
      'PlayerLogic',
      await viem.sendDeploymentTransaction('PlayerLogic'),
    );
    const castLogic = await deployed(
      'CastLogic',
      await viem.sendDeploymentTransaction('CastLogic', [], {
        libraries: { [LAKE_TABLES_LIBRARY]: lakeTables },
      }),
    );
    const shopLogic = await deployed(
      'ShopLogic',
      await viem.sendDeploymentTransaction('ShopLogic'),
    );
    const containerLogic = await deployed(
      'ContainerLogic',
      await viem.sendDeploymentTransaction('ContainerLogic'),
    );
    const lakebedLogic = await deployed(
      'LakebedLogic',
      await viem.sendDeploymentTransaction('LakebedLogic', [], {
        libraries: { [LAKE_TABLES_LIBRARY]: lakeTables },
      }),
    );
    const townLogic = await deployed(
      'TownLogic',
      await viem.sendDeploymentTransaction('TownLogic'),
    );
    const museumLogic = await deployed(
      'MuseumLogic',
      await viem.sendDeploymentTransaction('MuseumLogic'),
    );
    const revealLogic = await deployed(
      'RevealLogic',
      await viem.sendDeploymentTransaction('RevealLogic', [], {
        libraries: { [LAKE_TABLES_LIBRARY]: lakeTables },
      }),
    );
    const seasonStart = await latestTime(connection);
    await deployed(
      'DeepPullGame',
      await viem.sendDeploymentTransaction(
        'DeepPullGame',
        [seasonStart, seasonStart + 30n * DAY, 32],
        {
          libraries: {
            [LAKE_TABLES_LIBRARY]: lakeTables,
            [PLAYER_LOGIC_LIBRARY]: playerLogic,
            [CAST_LOGIC_LIBRARY]: castLogic,
            [SHOP_LOGIC_LIBRARY]: shopLogic,
            [CONTAINER_LOGIC_LIBRARY]: containerLogic,
            [LAKEBED_LOGIC_LIBRARY]: lakebedLogic,
            [TOWN_LOGIC_LIBRARY]: townLogic,
            [MUSEUM_LOGIC_LIBRARY]: museumLogic,
            [REVEAL_LOGIC_LIBRARY]: revealLogic,
          },
        },
      ),
    );
  });

  void it('measures the setup of the 16 lake tables', async function () {
    const tables: { entries: number; sample: Sample }[] = [];
    for (const lakeId of LAKE_IDS) {
      for (const slot of TABLE_SLOTS) {
        const stored = await sample(await game.write.initLakeZone([lakeId, slot]));
        tableSetupGas += stored.gas;
        tables.push({ entries: getLakeTable(lakeId, slot).entries.length, sample: stored });
      }
    }
    tables.sort((a, b) => a.entries - b.entries);
    const smallest = tables.at(0);
    const largest = tables.at(-1);
    assert.ok(smallest && largest);
    record('initSmallest', `Smallest table, ${smallest.entries} entries`, smallest.sample);
    record('initLargest', `Largest table, ${largest.entries} entries`, largest.sample);
  });

  void it('measures registration and the session key', async function () {
    const expiry = (await latestTime(connection)) + 7n * DAY;
    const value = parseEther('0.01');
    record(
      'register',
      'With a session key and gas money for it',
      await sample(
        await game.write.register([spareKey.account.address, expiry], {
          account: alice.account,
          value,
        }),
      ),
    );
    record(
      'setSession',
      'Replaces the session key, with gas money for the new one',
      await sample(
        await game.write.setSession([aliceKey.account.address, expiry], {
          account: alice.account,
          value,
        }),
      ),
    );
  });

  void it('measures casting', async function () {
    const toPond = await sample(await game.write.travel([1, 1], asKey));
    await arrive();

    // The first casts of a wallet are beginner casts (ADR 0017): a catch, and a full cargo. The
    // very first one starts the cargo from an empty handle, one trivial encryption more; that is
    // public state (no cast yet), so the rows start after it.
    await game.write.cast([3, 1, anchorOf(3)], asKey);
    await networkHelpers.time.increase(20);
    const beginner: Sample[] = [];
    for (const cell of [1, 2]) {
      beginner.push(await sample(await game.write.cast([cell, 1, anchorOf(cell)], asKey)));
      await networkHelpers.time.increase(20);
    }
    await game.write.setCargo([player, 1, 14_990, 100n]);
    beginner.push(await sample(await game.write.cast([4, 1, anchorOf(4)], asKey)));
    await game.write.setCargo([player, 1, 0, 0n]);
    record(
      'castBeginner',
      'Beginner luck (ADR 0017): one roll in the beginner table of the lake, the cell untouched; a catch or a full cargo',
      ...beginner,
    );
    await game.write.setCastCount([player, BEGINNER_LUCK_CASTS]);
    await networkHelpers.time.increase(20);

    record(
      'castUntouched',
      'First cast at a cell: the roll of the cell is drawn as well',
      await sample(await game.write.cast([0, 1, anchorOf(0)], asKey)),
    );

    /**
     * Puts `code` into a Village Pond Shore cell and casts there with the rope until the magnet
     * hooks it, or until it meets a drifter instead (ADR 0015). Misses are undone.
     */
    const castAt = async (cell: number, code: number, hooked = true): Promise<Sample> => {
      await game.write.setCellRoll([player, 1, cell, entryOf(1, 0, code).lowerBound]);
      await networkHelpers.time.increase(20);
      const attempt = { connection, game, player, sender: aliceKey, cell, toolClass: 1 };
      return sample((await castUntil(attempt, hooked)).hash);
    };
    const results = [
      await castAt(1, CODE.empty),
      await castAt(2, CODE.bottleCaps),
      await castAt(3, CODE.oldGrenade),
      await castAt(4, CODE.charcoalIron),
      await castAt(5, CODE.fencePanel),
      await castAt(6, CODE.sewingMachine),
    ];
    await game.write.setCargo([player, 1, 14_990, 100n]);
    results.push(await castAt(7, CODE.bottleCaps));
    await game.write.setCargo([player, 1, 0, 0n]);
    results.push(await castAt(8, CODE.bottleCaps, false));
    record(
      'castTouched',
      'Cell touched before, all seven results (Empty, Caught, Hazard, Almost, Heavy, Immovable, Cargo Full) of the object lying there, and a drifter',
      ...results,
    );

    const toTown = await sample(await game.write.travel([0, 1], asKey));
    await arrive();
    record('travel', 'Starter car, which burns no fuel, to a lake and back', toPond, toTown);
  });

  void it('measures selling and purchases', async function () {
    // The first sale of a player starts the lifetime earnings from an empty handle, which costs
    // one trivial encryption more. That is public state (the sales counter is zero), so the rows
    // below start after it.
    await game.write.sellCargo([1], asKey);
    const sellWith = async (grams: number, value: bigint): Promise<Sample> => {
      await game.write.setCargo([player, 1, grams, value]);
      return sample(await game.write.sellCargo([1], asKey));
    };
    record(
      'sellLoaded',
      'Loaded hold, two cargo values',
      await sellWith(3_000, 4_321n),
      await sellWith(14_000, 7n),
    );
    record(
      'sellEmpty',
      'Hold not loaded since the last sale',
      await sample(await game.write.sellCargo([1], asKey)),
    );

    // Selling chosen records (ADR 0019). The work depends on the number of records and on which
    // of them were opened, both public; the cargo is loaded so that every sale finds its records
    // in it.
    const pushed = async (word: bigint): Promise<bigint> => {
      await game.write.pushRecord([player, 1, word]);
      return (await game.read.recordCount([player])) - 1n;
    };
    const opened = async (word: bigint, tier: TierIndex, variant: 0 | 1 | 2 | 3) => {
      await game.write.pushAndOpen([player, 1, word, tierRollFor(tier), variant]);
      return (await game.read.recordCount([player])) - 1n;
    };
    const sellItems = async (ids: readonly bigint[]): Promise<Sample> => {
      await game.write.setCargo([player, 1, 4_000_000, 1_000_000n]);
      return sample(await game.write.sellItems([1, [...ids]], asKey));
    };
    record(
      'sellItemClosed',
      'One record, not opened: a catch, a hazard without the kit, an empty cast, and a closed container',
      await sellItems([await pushed(wordOfCode(CODE.bottleCaps))]),
      await sellItems([await pushed(wordOfCode(CODE.oldGrenade))]),
      await sellItems([await pushed(0n)]),
      await sellItems([await pushed(wordOfCode(VAULT_SAFE))]),
    );
    record(
      'sellItemOpened',
      'One opened record: a container with a Legendary content, one with the Torn Treasure Map, and a catch that held no container',
      await sellItems([await opened(wordOfCode(VAULT_SAFE), 5, 0)]),
      await sellItems([await opened(wordOfCode(VAULT_SAFE), 3, 3)]),
      await sellItems([await opened(wordOfCode(CODE.bottleCaps), 1, 0)]),
    );
    const fullBatch = async (open: boolean, tier: TierIndex, mix: 0 | 1): Promise<Sample> => {
      const ids: bigint[] = [];
      for (let index = 0; index < SELL_ITEMS_BATCH_MAX; index += 1) {
        const word = wordOfCode(index % 2 === mix ? VAULT_SAFE : CODE.bottleCaps);
        ids.push(open ? await opened(word, tier, 1) : await pushed(word));
      }
      return sellItems(ids);
    };
    record(
      'sellItemsClosed',
      `A full batch of ${SELL_ITEMS_BATCH_MAX} records, none opened, two mixes of catches and containers`,
      await fullBatch(false, 1, 0),
      await fullBatch(false, 1, 1),
    );
    record(
      'sellItemsOpened',
      `A full batch of ${SELL_ITEMS_BATCH_MAX} opened records, the largest sale: two mixes of contents`,
      await fullBatch(true, 1, 0),
      await fullBatch(true, 4, 1),
    );

    const purchase = async (coins: bigint, sku: number) => {
      await game.write.setCoins([player, coins]);
      const requested = await sample(await game.write.requestPurchase([sku, 1], asKey));
      const [, id, , , ebool] = await game.read.pendingPurchaseOf([player]);
      const { clearValue, checkSignaturesArgs: proof } =
        await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool });
      const finalized = await sample(
        await game.write.finalizePurchase(
          [player, id, proof.abiEncodedCleartexts, proof.decryptionProof],
          { account: stranger.account },
        ),
      );
      return { ok: clearValue, requested, finalized };
    };
    const paid = await purchase(1_000n, magnetSku(1, 2));
    const refused = await purchase(10n, magnetSku(1, 3));
    assert.equal(paid.ok, true);
    assert.equal(refused.ok, false);
    record(
      'requestPurchase',
      'Magnet upgrade, with and without enough coins',
      paid.requested,
      refused.requested,
    );
    record('finalizeApplied', 'Proof of a paid magnet upgrade', paid.finalized);
    record('finalizeRefused', 'Proof of a purchase the coins did not cover', refused.finalized);
  });

  void it('measures a trip that burns fuel and the tow home', async function () {
    await game.write.setMagnetLevel([player, 2, 1]);
    await game.write.setFuel([player, 2, fuelUnits(0, 4, 2)]);
    await game.write.setCoins([player, 1_000n]);
    record(
      'travelFueled',
      'Pickup, which burns fuel, to Quarry Lake',
      await sample(await game.write.travel([4, 2], asKey)),
    );
    await arrive();
    record(
      'towToTown',
      'Pickup at Quarry Lake with an empty tank',
      await sample(await game.write.towToTown(asKey)),
    );
  });

  void it('measures container opening', async function () {
    // Written cargo and map handles, so that the three openings share one public state.
    await game.write.setCargo([player, 1, 0, 0n]);
    await game.write.setMapCount([player, 0]);
    const open = async (word: bigint): Promise<Sample> => {
      await game.write.pushRecord([player, 1, word]);
      const recordId = (await game.read.recordCount([player])) - 1n;
      return sample(await game.write.openContainer([recordId], asKey));
    };
    record(
      'openContainer',
      'A caught container, another catch, and a record without an outcome',
      await open(wordOfCode(VAULT_SAFE)),
      await open(wordOfCode(CODE.bottleCaps)),
      await open(0n),
    );
  });

  void it('measures the detector and treasure maps', async function () {
    // The tow takes twice the travel time.
    await arrive();
    await game.write.setCoins([player, 100_000n]);
    assert.equal(await buy(connection, game, player, aliceKey, detectorSku(1)), true);
    await game.write.travel([1, 1], asKey);
    await arrive();
    record(
      'scanSmallNew',
      '3 x 3 window over cells nobody touched: their rolls are drawn as well',
      await sample(await game.write.scan([65], asKey)),
    );
    record(
      'scanSmall',
      '3 x 3 window over cells touched before',
      await sample(await game.write.scan([65], asKey)),
    );

    await game.write.setMapCount([player, 1]);
    const useMap = async (cell: number): Promise<Sample> => {
      await game.write.setCellRoll([player, 1, cell, 0]);
      return sample(await game.write.useTreasureMap([cell, anchorOf(cell)], asKey));
    };
    record(
      'useTreasureMap',
      'Cell touched before, with and without a map',
      await useMap(20),
      await useMap(21),
    );

    await game.write.travel([0, 1], asKey);
    await arrive();
    assert.equal(await buy(connection, game, player, aliceKey, detectorSku(2)), true);
    await game.write.travel([1, 1], asKey);
    await arrive();
    record(
      'scanLargeNew',
      '5 x 5 window over cells nobody touched: their rolls are drawn as well',
      await sample(await game.write.scan([117], asKey)),
    );
    record(
      'scanLarge',
      '5 x 5 window over cells touched before',
      await sample(await game.write.scan([117], asKey)),
    );
    await game.write.travel([0, 1], asKey);
    await arrive();
  });

  void it('measures missions, cosmetics, and the museum', async function () {
    // The detector purchases of today complete the purchase mission.
    record(
      'claimMission',
      'A completed mission of the day',
      await sample(await game.write.claimMission([day, 2], asKey)),
    );
    assert.equal(await buy(connection, game, player, aliceKey, cosmeticSku(1)), true);
    record(
      'equipCosmetic',
      'An owned hat into its slot',
      await sample(await game.write.equipCosmetic([0, 1], asKey)),
    );

    await game.write.pushRecord([player, 1, wordOfCode(CODE.bottleCaps)]);
    const recordId = (await game.read.recordCount([player])) - 1n;
    record(
      'exhibit',
      'A record that was not opened',
      await sample(await game.write.exhibit([recordId], asKey)),
    );
    const { outcome } = await game.read.getRecord([player, recordId]);
    const { cleartexts, proof } = await publicProof(connection, [outcome]);
    record(
      'finalizeExhibit',
      'First discovery of a direct item',
      await sample(
        await game.write.finalizeExhibit([player, recordId, cleartexts, proof], {
          account: stranger.account,
        }),
      ),
    );
  });

  void it('measures the season reveal', async function () {
    // A second player with 40 complete records and a sale, so that two scores exist.
    await game.write.register([bobKey.account.address, (await latestTime(connection)) + DAY], {
      account: bob.account,
    });
    const capsRoll = entryOf(1, 0, CODE.bottleCaps).lowerBound;
    const capsWord = wordOfCode(CODE.bottleCaps);
    for (let index = 0; index < 40; index += 1) {
      await game.write.pushFullRecord([rival, 0, 2_000, capsRoll, 1, capsWord, 0]);
    }
    await game.write.setCargo([rival, 1, 100, 400n]);
    await game.write.sellCargo([1], { account: bobKey.account });
    await networkHelpers.time.increase(Number(31n * DAY));

    record('revealScores', 'Two players who sold', await sample(await game.write.revealScores()));
    const scores = await publicProof(connection, [
      await game.read.lifetimeEarningsOf([player]),
      await game.read.lifetimeEarningsOf([rival]),
    ]);
    record(
      'publishScores',
      'The proven scores of two players',
      await sample(await game.write.publishScores([scores.cleartexts, scores.proof])),
    );
    record(
      'revealRecords',
      'A full batch of 40 records',
      await sample(await game.write.revealRecords([rival, 0n, 40])),
    );
    const revealed = await game.read.getRecord([rival, 0n]);
    const recordProof = await publicProof(connection, [
      revealed.roll,
      revealed.result,
      revealed.outcome,
    ]);
    record(
      'verifyRecord',
      'A caught item, not opened',
      await sample(
        await game.write.verifyRecord([rival, 0n, recordProof.cleartexts, recordProof.proof]),
      ),
    );
  });

  void it('keeps every function and contract within its budget and the reports current', async function () {
    const rowById = new Map<RowId, BudgetRow>();
    for (const { id, fn, rule } of ROWS) {
      const row = measured.get(id);
      assert.ok(row, `${id} was not measured`);
      rowById.set(id, { fn, rule, state: row.state, samples: row.samples });
    }
    const gasOf = (id: RowId): bigint => {
      const row = rowById.get(id);
      assert.ok(row);
      return maxGas(row);
    };
    const purchases = MAIN_PROGRESSION.length + PROGRESSION.roundTrips;
    const travelGas =
      gasOf('travel') > gasOf('travelFueled') ? gasOf('travel') : gasOf('travelFueled');

    const report: BudgetReport = {
      versions: await pinnedVersions(),
      rows: [...rowById.values()],
      contracts,
      tableSetupGas,
      progression: [
        { label: '`register`', count: 1, gasEach: gasOf('register') },
        {
          label: '`cast`, beginner luck',
          count: BEGINNER_LUCK_CASTS,
          gasEach: gasOf('castBeginner'),
        },
        {
          label: '`cast`, after beginner luck',
          count: PROGRESSION.casts - BEGINNER_LUCK_CASTS,
          gasEach: gasOf('castTouched'),
        },
        {
          label: '`openContainer`',
          count: PROGRESSION.containerOpenings,
          gasEach: gasOf('openContainer'),
        },
        {
          label: `\`travel\`, ${PROGRESSION.roundTrips} round trips`,
          count: 2 * PROGRESSION.roundTrips,
          gasEach: travelGas,
        },
        { label: '`sellCargo`', count: PROGRESSION.roundTrips, gasEach: gasOf('sellLoaded') },
        {
          label: `\`requestPurchase\`, ${MAIN_PROGRESSION.length} upgrades and ${PROGRESSION.roundTrips} fuel purchases`,
          count: purchases,
          gasEach: gasOf('requestPurchase'),
        },
        { label: '`finalizePurchase`', count: purchases, gasEach: gasOf('finalizeApplied') },
      ],
    };

    assert.deepEqual(
      contracts.map((contract) => contract.name),
      [
        'LakeTables',
        'PlayerLogic',
        'CastLogic',
        'ShopLogic',
        'ContainerLogic',
        'LakebedLogic',
        'TownLogic',
        'MuseumLogic',
        'RevealLogic',
        'DeepPullGame',
      ],
      'not every contract of a season was measured',
    );
    assert.deepEqual(budgetViolations(report), []);

    const hcuReport = renderHcuReport(report);
    if (WRITE_REPORTS) {
      await writeFile(HCU_FILE, hcuReport, 'utf8');
      await writeFile(GAS_FILE, renderGasReport(report), 'utf8');
      return;
    }
    const committed = await readFile(HCU_FILE, 'utf8').catch(() => '');
    assert.equal(
      committed.replaceAll('\r\n', '\n'),
      hcuReport,
      'HCU.md is out of date: run `pnpm --filter @deeppull/contracts test:budget` and commit the result',
    );
  });
});
