import { COLLECTION_SIZE, CONTAINER_CONTENTS, LAKEBED_ENTRIES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { modelSlotOf } from '../../assets/manifest.ts';
import { catalogEntry, type MuseumMasks } from '../../knowledge/museum.ts';
import {
  BOARD_SLOT,
  CASE_PLACES,
  CASE_SHELVES,
  PEDESTALS,
  PEDESTAL_SLOT,
  PLAQUE_SLOT,
  WALL_CASE_SLOT,
  boardPoses,
  casePiecePose,
  fitOnPoint,
  inFrame,
  pieceSlot,
  placeOf,
  plaquePose,
  showcaseCodes,
  wallCases,
} from './hall-displays.ts';
import { MUSEUM_HALL, hallFloor, museumHallLayout, piecesOf } from './hall-layout.ts';

const CASES = wallCases();
const { halfWidth, halfLength } = hallFloor(MUSEUM_HALL);
const CODES = [...LAKEBED_ENTRIES, ...CONTAINER_CONTENTS].map((entry) => entry.code);
/** Half the width of a wall case over its cornice. */
const CASE_HALF_WIDTH = 1.83 / 2;
/** Columns are about this wide; nothing stands within half of it of a column's middle. */
const COLUMN_CLEARANCE = 0.5;

function masks(codes: readonly number[]): MuseumMasks {
  let itemMask = 0n;
  let contentMask = 0;
  for (const code of codes) {
    if (code >= 101) contentMask |= 1 << (code - 101);
    else itemMask |= 1n << BigInt(code);
  }
  return { itemMask, contentMask };
}

describe('museum hall displays', () => {
  it('names shipped model slots', () => {
    for (const slot of [WALL_CASE_SLOT, PEDESTAL_SLOT, PLAQUE_SLOT, BOARD_SLOT]) {
      expect(modelSlotOf(slot).group).toBe('museum');
    }
    for (const code of CODES) expect(modelSlotOf(pieceSlot(code)).id).toBe(pieceSlot(code));
  });

  it('gives each of the 124 entries one place in the wall cases', () => {
    const placed = CASES.flatMap((wallCase) => wallCase.codes).filter(
      (code): code is number => code !== undefined,
    );
    expect(placed).toHaveLength(COLLECTION_SIZE);
    expect(new Set(placed)).toEqual(new Set(CODES));
    for (const wallCase of CASES) expect(wallCase.codes).toHaveLength(CASE_PLACES);
    // A kind starts in a case of its own: no case mixes items with anything else.
    for (const wallCase of CASES) {
      const kinds = new Set(
        wallCase.codes.flatMap((code) => (code === undefined ? [] : [catalogEntry(code).kind])),
      );
      if (kinds.has('item') || kinds.has('content')) expect(kinds.size).toBe(1);
    }
  });

  it('stands the cases against the long walls, clear of each other and of the columns', () => {
    const columns = piecesOf(museumHallLayout(), 'column');
    for (const wallCase of CASES) {
      const { x, z, heading } = wallCase.pose;
      // The back on the wall, the front toward the middle of the hall.
      expect(Math.abs(x)).toBeCloseTo(halfWidth - 0.23, 6);
      expect(Math.sin(heading) * Math.sign(x)).toBeCloseTo(-1, 6);
      expect(Math.abs(z) + CASE_HALF_WIDTH).toBeLessThan(halfLength);
      for (const column of columns) {
        if (Math.sign(column.x) !== Math.sign(x) || Math.abs(column.x) < halfWidth) continue;
        expect(Math.abs(column.z - z)).toBeGreaterThan(CASE_HALF_WIDTH + COLUMN_CLEARANCE);
      }
      for (const other of CASES) {
        if (other === wallCase || Math.sign(other.pose.x) !== Math.sign(x)) continue;
        expect(Math.abs(other.pose.z - z)).toBeGreaterThanOrEqual(2 * CASE_HALF_WIDTH);
      }
    }
  });

  it('puts every piece on a shelf inside its case, and its plaque on the wall above', () => {
    for (const wallCase of CASES) {
      for (let place = 0; place < CASE_PLACES; place += 1) {
        const piece = casePiecePose(wallCase, place);
        expect(CASE_SHELVES).toContain(piece.y);
        // In front of the wall, inside the case.
        expect(halfWidth - Math.abs(piece.x)).toBeGreaterThan(0.23);
        expect(halfWidth - Math.abs(piece.x)).toBeLessThan(0.5);
        expect(Math.abs(piece.z - wallCase.pose.z)).toBeLessThan(CASE_HALF_WIDTH);
        const plaque = plaquePose(wallCase, place);
        expect(Math.abs(plaque.x)).toBeCloseTo(halfWidth, 6);
        expect(plaque.y).toBeGreaterThan(2.09);
        expect(Math.abs(plaque.z - wallCase.pose.z)).toBeLessThan(CASE_HALF_WIDTH);
      }
      const plaques = Array.from({ length: CASE_PLACES }, (_, place) => {
        const pose = plaquePose(wallCase, place);
        return `${pose.y.toFixed(3)},${pose.z.toFixed(3)}`;
      });
      expect(new Set(plaques).size).toBe(CASE_PLACES);
    }
  });

  it('finds the place of a code', () => {
    const at = placeOf(CASES, 1);
    expect(at?.place).toBe(CASES[0]?.codes.indexOf(1));
    expect(placeOf(CASES, 999)).toBeUndefined();
  });

  it('shows the finds worth the most points on the pedestals', () => {
    expect(showcaseCodes(masks([]))).toEqual([]);
    const all = showcaseCodes(masks(CODES));
    expect(all).toHaveLength(PEDESTALS.length);
    const points = all.map((code) => catalogEntry(code).points);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    const best = Math.max(...CODES.map((code) => catalogEntry(code).points));
    expect(points[0]).toBe(best);
    expect(showcaseCodes(masks([1, 2]))).toEqual(
      [1, 2].sort((a, b) => catalogEntry(b).points - catalogEntry(a).points || b - a),
    );
  });

  it('keeps the pedestals and the boards inside the hall, facing the entrance', () => {
    for (const pose of [...PEDESTALS, ...boardPoses()]) {
      expect(Math.abs(pose.x)).toBeLessThan(halfWidth - 1);
      expect(Math.abs(pose.z)).toBeLessThan(halfLength);
      expect(Math.cos(pose.heading)).toBeCloseTo(-1, 6);
    }
  });

  it('turns points of a frame into the hall', () => {
    const pose = { x: 2, y: 1, z: 3, heading: Math.PI / 2 };
    const point = inFrame(pose, { x: 0, y: 0.5, z: 1 }, 0.25);
    // +Z of a frame turned by a quarter is +X of the hall.
    expect(point.x).toBeCloseTo(3, 6);
    expect(point.y).toBeCloseTo(1.5, 6);
    expect(point.z).toBeCloseTo(3, 6);
    expect(point.heading).toBeCloseTo(Math.PI / 2 + 0.25, 6);
  });

  it('fits a model on its point, its largest side at most the size', () => {
    const fit = fitOnPoint({ x: 0.1, y: 0.5, z: 0 }, { x: 0.2, y: 0.5, z: 0.1 }, 0.25);
    expect(fit.scale).toBeCloseTo(0.25, 6);
    // The middle of the box bottom lands on the point.
    expect(0.1 * fit.scale + fit.offset.x).toBeCloseTo(0, 6);
    expect((0.5 - 0.5) * fit.scale + fit.offset.y).toBeCloseTo(0, 6);
    // A tiny piece is enlarged, but not without limit.
    expect(fitOnPoint({ x: 0, y: 0, z: 0 }, { x: 0.01, y: 0.01, z: 0.01 }, 0.2).scale).toBe(6);
    expect(fitOnPoint({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 0.2).scale).toBe(1);
  });
});
