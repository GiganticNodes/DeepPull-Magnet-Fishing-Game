import { describe, expect, it } from 'vitest';

import { modelSlotOf } from '../../assets/manifest.ts';
import { forwardOf } from '../world-layout.ts';
import {
  BAY_METERS,
  HALL_MODULE_SLOTS,
  MUSEUM_HALL,
  WALL_DEPTH_METERS,
  hallFloor,
  museumHallLayout,
  piecesOf,
  placeHall,
  type HallPiece,
} from './hall-layout.ts';

const PIECES = museumHallLayout();
const { halfWidth, halfLength } = hallFloor(MUSEUM_HALL);

/** The point of a wall module's front face: half the slab in front of its origin. */
function frontFace(piece: HallPiece): { x: number; z: number } {
  const forward = forwardOf(piece.heading);
  return {
    x: piece.x + forward.x * (WALL_DEPTH_METERS / 2),
    z: piece.z + forward.z * (WALL_DEPTH_METERS / 2),
  };
}

describe('museum hall layout', () => {
  it('names a model slot of the manifest for each module', () => {
    for (const slot of Object.values(HALL_MODULE_SLOTS)) {
      expect(() => modelSlotOf(slot)).not.toThrow();
    }
  });

  it('is a 12 by 24 m hall of 4 m bays', () => {
    expect(BAY_METERS).toBe(4);
    expect(halfWidth).toBe(6);
    expect(halfLength).toBe(12);
  });

  it('closes every side with one module per bay and one doorway', () => {
    const sides = 2 * (MUSEUM_HALL.widthBays + MUSEUM_HALL.lengthBays);
    expect(piecesOf(PIECES, 'wall')).toHaveLength(sides - 1);
    expect(piecesOf(PIECES, 'doorway')).toHaveLength(1);
  });

  it('puts the doorway in the middle of the entrance side, facing into the hall', () => {
    const [doorway] = piecesOf(PIECES, 'doorway');
    expect(doorway).toBeDefined();
    if (doorway === undefined) return;
    expect(doorway.x).toBeCloseTo(0, 10);
    expect(frontFace(doorway).z).toBeCloseTo(-halfLength, 10);
    expect(doorway.heading).toBe(0);
  });

  it('stands every wall with its front face on the floor edge, facing the middle', () => {
    for (const piece of [...piecesOf(PIECES, 'wall'), ...piecesOf(PIECES, 'doorway')]) {
      const face = frontFace(piece);
      const onEdge =
        Math.abs(Math.abs(face.x) - halfWidth) < 1e-9 ||
        Math.abs(Math.abs(face.z) - halfLength) < 1e-9;
      expect(onEdge, JSON.stringify(piece)).toBe(true);
      // Facing in: the middle of the hall lies ahead.
      const forward = forwardOf(piece.heading);
      expect(-face.x * forward.x - face.z * forward.z).toBeGreaterThan(0);
    }
  });

  it('leaves no gap and no overlap along a side', () => {
    const entrance = PIECES.filter((piece) => piece.module !== 'column' && piece.heading === 0)
      .map((piece) => piece.x)
      .sort((a, b) => a - b);
    expect(entrance).toEqual([-4, 0, 4]);
    const left = PIECES.filter(
      (piece) => piece.module === 'wall' && Math.abs(piece.heading - Math.PI / 2) < 1e-9,
    )
      .map((piece) => piece.z)
      .sort((a, b) => a - b);
    expect(left).toEqual([-10, -6, -2, 2, 6, 10]);
  });

  it('covers the four corners and every second seam of the long walls with columns', () => {
    const columns = piecesOf(PIECES, 'column');
    const corners = columns.filter(
      (column) => Math.abs(column.x) === halfWidth && Math.abs(column.z) === halfLength,
    );
    expect(corners).toHaveLength(4);
    // Seams of the five bay long walls lie at z -6, -2, 2, 6; every second one: -2 and 6.
    const seams = columns
      .filter((column) => Math.abs(column.z) !== halfLength)
      .map((column) => `${column.x}:${column.z}`)
      .sort();
    expect(seams).toEqual(['-6:-4', '-6:4', '6:-4', '6:4']);
  });

  it('builds other halls and refuses impossible ones', () => {
    const small = museumHallLayout({
      widthBays: 2,
      lengthBays: 2,
      doorwayBay: 0,
      seamColumnEvery: 0,
    });
    expect(piecesOf(small, 'column')).toHaveLength(4);
    expect(piecesOf(small, 'wall')).toHaveLength(7);
    expect(() => museumHallLayout({ ...MUSEUM_HALL, doorwayBay: 3 })).toThrow(RangeError);
    expect(() => museumHallLayout({ ...MUSEUM_HALL, lengthBays: 2.5 })).toThrow(RangeError);
    expect(() => museumHallLayout({ ...MUSEUM_HALL, widthBays: 0 })).toThrow(RangeError);
    expect(() => museumHallLayout({ ...MUSEUM_HALL, seamColumnEvery: -1 })).toThrow(RangeError);
  });

  it('turns and moves the whole hall with its origin', () => {
    const origin = { x: 100, z: -50, heading: Math.PI / 2 };
    const placed = placeHall(PIECES, origin);
    const [doorway] = piecesOf(placed, 'doorway');
    // The entrance side lies at -Z of the hall: at -X of the world when the hall looks along +X.
    expect(doorway?.x).toBeCloseTo(100 - halfLength - WALL_DEPTH_METERS / 2, 9);
    expect(doorway?.z).toBeCloseTo(-50, 9);
    expect(doorway?.heading).toBeCloseTo(Math.PI / 2, 12);
    expect(placed).toHaveLength(PIECES.length);
  });
});
