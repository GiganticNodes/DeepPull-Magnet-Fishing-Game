import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ROLL_SLOTS,
  lakebedEntryByCode,
  lakeZoneTables,
  lookupPlain,
  type LakeZoneEntry,
} from '@deeppull/game-data';
import { network } from 'hardhat';

import { deployGame } from '../helpers/game.ts';

/** Rolls of the statistical test (PRD 12.9) and how many of them one transaction draws. */
const ROLLS = 10_000;
const BATCH = 100;

/** Largest accepted distance from the expected count, in standard deviations. */
const TOLERANCE_SIGMAS = 5;

/** What a roll range means to a player: nothing, a hazard, a container, or an item of a tier. */
function groupOf(entry: LakeZoneEntry): string {
  if (entry.kind !== 'item') return entry.kind;
  const item = lakebedEntryByCode(entry.code);
  assert.ok(item.kind === 'item');
  return `tier ${item.tier}`;
}

/** Fails unless `hits` of `ROLLS` draws is what a chance of `share` allows. */
function assertWithinTolerance(hits: number, share: number, what: string): void {
  const expected = ROLLS * share;
  const deviation = Math.sqrt(ROLLS * share * (1 - share));
  assert.ok(
    Math.abs(hits - expected) <= TOLERANCE_SIGMAS * deviation + 1,
    `${what}: ${hits} hits, expected ${expected.toFixed(1)} with a deviation of ${deviation.toFixed(1)}`,
  );
}

void describe('lakebed statistics', async function () {
  const connection = await network.create();
  const { fhevm } = connection;
  const { game } = await deployGame(connection, { initTables: false });

  // The rolls are drawn by `FHE.randEuint16`, as a cast draws them, and read from the cleartext
  // mock. The lookup test shows that the encrypted lookup resolves a roll like the plaintext
  // table, so mapping the rolls through the table gives the distribution of cast outcomes.
  const rolls: number[] = [];

  void it(`draws ${ROLLS} cell rolls that are spread evenly over the 16 bit range`, async function () {
    for (let drawn = 0; drawn < ROLLS; drawn += BATCH) {
      await game.write.drawRolls([BATCH]);
      const handles = await game.read.drawnRolls([BigInt(drawn), BigInt(BATCH)]);
      rolls.push(
        ...(await Promise.all(handles.map((euint16) => fhevm.cleartextDb.readUint16({ euint16 })))),
      );
    }
    assert.equal(rolls.length, ROLLS);

    const slices = 16;
    const hits = new Array<number>(slices).fill(0);
    for (const roll of rolls) {
      const slice = Math.floor((roll * slices) / ROLL_SLOTS);
      hits[slice] = (hits[slice] ?? 0) + 1;
    }
    for (const [slice, count] of hits.entries()) {
      assertWithinTolerance(count, 1 / slices, `slice ${slice} of the roll range`);
    }
  });

  void it('matches the published odds of every lake zone', function () {
    assert.equal(rolls.length, ROLLS, 'the rolls were not drawn');
    for (const table of lakeZoneTables()) {
      const slots = new Map<string, number>();
      for (const entry of table.entries) {
        slots.set(groupOf(entry), (slots.get(groupOf(entry)) ?? 0) + entry.slots);
      }
      const hits = new Map<string, number>();
      for (const roll of rolls) {
        const group = groupOf(lookupPlain(table.lakeId, table.zone, roll));
        hits.set(group, (hits.get(group) ?? 0) + 1);
      }
      for (const [group, groupSlots] of slots) {
        assertWithinTolerance(
          hits.get(group) ?? 0,
          groupSlots / ROLL_SLOTS,
          `lake ${table.lakeId} zone ${table.zone}, ${group}`,
        );
      }
    }
  });
});
