import assert from 'node:assert/strict';
import process from 'node:process';
import { describe, it } from 'node:test';

import {
  LAKE_IDS,
  TABLE_SLOTS,
  getLakeZoneTable,
  lakeTables as rollTables,
  lookupPlain,
  unpackOutcomeWord,
  type RollTable,
} from '@deeppull/game-data';
import { network } from 'hardhat';

import { LAKE_TABLES_LIBRARY } from '../helpers/tables.ts';

/**
 * `DEEPPULL_FULL=1` checks the first and last roll of every entry of every
 * table (about a thousand encrypted lookups). The default checks a spread.
 */
const FULL = process.env.DEEPPULL_FULL === '1';

/** First and last roll of the entries to check for one table. */
function boundaryRolls(table: RollTable): number[] {
  const rolls: number[] = [];
  table.entries.forEach((entry, index) => {
    const selected = FULL || index === 0 || index === table.entries.length - 1 || index % 6 === 0;
    if (selected) rolls.push(entry.lowerBound, entry.lowerBound + entry.slots - 1);
  });
  return rolls;
}

const label = (table: RollTable, roll: number): string =>
  `lake ${table.lakeId} slot ${table.slot} roll ${roll}`;

void describe('LakeTables', async function () {
  const { viem } = await network.create();
  const lakeTables = await viem.deployContract('LakeTables');

  void it('holds as many entries per lake table as the generated tables', async function () {
    for (const table of rollTables()) {
      assert.equal(
        await lakeTables.read.entryCount([table.lakeId, table.slot]),
        BigInt(table.entries.length),
      );
    }
  });

  void it('publishes the thresholds of every lake table', async function () {
    for (const table of rollTables()) {
      assert.deepEqual(await lakeTables.read.thresholds([table.lakeId, table.slot]), [
        table.tMetal,
        table.tValuable,
        table.tTreasure,
      ]);
    }
  });

  void it('resolves the first and last roll of every entry like the TypeScript lookup', async function () {
    for (const table of rollTables()) {
      for (const entry of table.entries) {
        for (const roll of [entry.lowerBound, entry.lowerBound + entry.slots - 1]) {
          assert.equal(
            await lakeTables.read.lookupPlain([table.lakeId, table.slot, roll]),
            entry.word,
            label(table, roll),
          );
        }
      }
    }
  });

  void it('rejects an unknown lake or table slot', async function () {
    await assert.rejects(lakeTables.read.entryCount([0, 0]));
    await assert.rejects(lakeTables.read.entryCount([5, 0]));
    await assert.rejects(lakeTables.read.lookupPlain([1, 4, 0]));
  });
});

void describe('FheLookup', async function () {
  const { fhevm, viem } = await network.create();
  const lakeTables = await viem.deployContract('LakeTables');
  const harness = await viem.deployContract('FheLookupHarness', [], {
    libraries: { [LAKE_TABLES_LIBRARY]: lakeTables.address },
  });
  for (const lakeId of LAKE_IDS) {
    for (const slot of TABLE_SLOTS) {
      await harness.write.initLakeZone([lakeId, slot]);
    }
  }

  const readWord = async (): Promise<bigint> =>
    fhevm.cleartextDb.readUint64({ euint64: await harness.read.word() });

  void it('refuses to store the leaves of a lake zone twice', async function () {
    await assert.rejects(harness.write.initLakeZone([1, 0]));
  });

  void it(
    'looks up the first and last roll of table entries like the plaintext table',
    { timeout: 3_600_000 },
    async function () {
      for (const table of rollTables()) {
        for (const roll of boundaryRolls(table)) {
          await harness.write.lookupRoll([table.lakeId, table.slot, roll]);
          assert.equal(
            await readWord(),
            lookupPlain(table.lakeId, table.slot, roll).word,
            label(table, roll),
          );
        }
      }
    },
  );

  void it('resolves random rolls to the entry of the plaintext table', async function () {
    for (const lakeId of LAKE_IDS) {
      for (let sample = 0; sample < 4; sample += 1) {
        await harness.write.lookupRandom([lakeId, 2]);
        const roll = await fhevm.cleartextDb.readUint16({ euint16: await harness.read.roll() });
        assert.equal(
          await readWord(),
          lookupPlain(lakeId, 2, roll).word,
          `lake ${lakeId} roll ${roll}`,
        );
      }
    }
  });

  void it('unpacks a word into code, grams, and value', async function () {
    // The Steam Tractor has the largest weight and the largest value of the catalog.
    const entry = getLakeZoneTable(4, 2).entries.find((candidate) => candidate.code === 48);
    assert.ok(entry);
    const fields = unpackOutcomeWord(entry.word);
    await harness.write.lookupRoll([4, 2, entry.lowerBound]);
    assert.equal(
      await fhevm.cleartextDb.readUint8({ euint8: await harness.read.code() }),
      fields.code,
    );
    assert.equal(
      await fhevm.cleartextDb.readUint32({ euint32: await harness.read.grams() }),
      fields.grams,
    );
    assert.equal(
      await fhevm.cleartextDb.readUint64({ euint64: await harness.read.value() }),
      BigInt(fields.value),
    );
  });

  void it('unpacks an empty cell into zeros', async function () {
    await harness.write.lookupRoll([1, 0, 0]);
    assert.equal(await fhevm.cleartextDb.readUint8({ euint8: await harness.read.code() }), 0);
    assert.equal(await fhevm.cleartextDb.readUint32({ euint32: await harness.read.grams() }), 0);
    assert.equal(await fhevm.cleartextDb.readUint64({ euint64: await harness.read.value() }), 0n);
  });

  void it('subtracts with saturation at zero', async function () {
    for (const [a, b, expected] of [
      [50n, 30n, 20n],
      [30n, 50n, 0n],
      [7n, 7n, 0n],
    ] as const) {
      await harness.write.saturatingSub([a, b]);
      assert.equal(
        await fhevm.cleartextDb.readUint64({ euint64: await harness.read.difference() }),
        expected,
        `${a} - ${b}`,
      );
    }
  });

  void it('keeps the largest lookup below 6,500,000 HCU and 500,000 HCU of depth', async function () {
    // Quarry Lake holds the largest tables since the second item block (ADR 0022): 57 entries,
    // 56 comparisons and 56 selects at 110,000 HCU a pair.
    const largest = getLakeZoneTable(4, 2);
    assert.equal(largest.entries.length, 57);
    const hash = await harness.write.lookupRoll([4, 2, 65_535]);
    const hcu = await fhevm.computeTransactionHCU(hash);
    assert.ok(hcu.globalHCU < 6_500_000, `total HCU ${hcu.globalHCU}`);
    assert.ok(hcu.maxHCUDepth < 500_000, `HCU depth ${hcu.maxHCUDepth}`);
  });
});
