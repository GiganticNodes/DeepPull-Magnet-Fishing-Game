import assert from 'node:assert/strict';

import {
  decodeCastResult,
  CELL_COUNT,
  getLakeZoneTable,
  lakeZoneTables,
  shoreCellFacing,
  type CastResult,
  type LakeId,
  type ZoneId,
} from '@deeppull/game-data';
import type { NetworkConnection } from 'hardhat/types/network';

import type { Game, Wallet } from './game.ts';

/** Catalog codes that Village Pond Shore holds. The rope at level 1 lifts 2 kg. */
export const POND_SHORE_CODE = {
  empty: 0,
  bottleCaps: 1, // 0.05 kg, Junk, sells for 2
  fencePanel: 6, // 8 kg: Heavy for a 2 kg magnet
  charcoalIron: 27, // 3.5 kg: Almost for a 2 kg magnet
  sewingMachine: 31, // 30 kg: Immovable for a 2 kg magnet
  oldGrenade: 58, // 0.6 kg hazard, penalty 15
} as const;

/**
 * The shore cell nearest a cell: where a player casting at it stands (ADR 0016). A shore cell is
 * its own anchor.
 */
export function anchorOf(cell: number): number {
  // Cells off the grid have no shore cell facing them: name the corner, the cell check comes first.
  return cell >= CELL_COUNT ? 0 : shoreCellFacing(cell);
}

/** The packed outcome word of a lakebed code, as the tables carry it. */
export function wordOfCode(code: number): bigint {
  for (const table of lakeZoneTables()) {
    const entry = table.entries.find((candidate) => candidate.code === code);
    if (entry !== undefined) return entry.word;
  }
  throw new RangeError(`code ${code} is in no lake zone table`);
}

/** The table entry of `code` in a lake zone. Its lower bound is a roll that resolves to it. */
export function entryOf(lakeId: LakeId, zone: ZoneId, code: number) {
  const entry = getLakeZoneTable(lakeId, zone).entries.find((candidate) => candidate.code === code);
  assert.ok(entry, `code ${code} is not in lake ${lakeId} zone ${zone}`);
  return entry;
}

/** What `castUntil` needs to cast and to read the result of the cast. */
export interface CastAttempt {
  readonly connection: NetworkConnection;
  readonly game: Game;
  /** The wallet whose records grow. */
  readonly player: `0x${string}`;
  /** The wallet or session key that sends the cast. */
  readonly sender: Wallet;
  readonly cell: number;
  readonly toolClass: number;
}

/** A cast that went through, with its record and its decoded result. */
export interface CastDone {
  readonly hash: `0x${string}`;
  readonly recordId: bigint;
  readonly record: Awaited<ReturnType<Game['read']['getRecord']>>;
  /** The stored result code, 0 to 6, plus `HOOKED_RESULT_FLAG` when the cast hooked. */
  readonly code: number;
  readonly result: CastResult;
  readonly hooked: boolean;
}

/**
 * Casts once and keeps the cast only when the magnet met the wanted object: the one lying in the
 * cell (`hooked`) or one drifting through. A cast that met the other is undone with a chain
 * snapshot and sent again a second later, so the coin (seeded by the block time on the mock) is
 * drawn anew and the test sees the planted object without any side effect of the misses.
 */
export async function castUntil(attempt: CastAttempt, hooked: boolean): Promise<CastDone> {
  const { connection, game, player, sender, cell, toolClass } = attempt;
  for (let tries = 0; tries < 40; tries += 1) {
    const snapshot = await connection.networkHelpers.takeSnapshot();
    const hash = await game.write.cast([cell, toolClass, anchorOf(cell)], {
      account: sender.account,
    });
    const recordId = (await game.read.recordCount([player])) - 1n;
    const record = await game.read.getRecord([player, recordId]);
    const code = await connection.fhevm.cleartextDb.readUint8({ euint8: record.result });
    const decoded = decodeCastResult(code);
    if (decoded.hooked === hooked) return { hash, recordId, record, code, ...decoded };
    await snapshot.restore();
    await connection.networkHelpers.time.increase(1);
  }
  throw new Error(`40 casts at cell ${cell} never ${hooked ? 'hooked' : 'missed'} the cell.`);
}
