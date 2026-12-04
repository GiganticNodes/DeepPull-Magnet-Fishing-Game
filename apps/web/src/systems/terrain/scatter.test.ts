import { describe, expect, it } from 'vitest';

import { pointAlong } from '../world-layout.ts';
import { chunkAt } from './chunks.ts';
import { groundHeight } from './ground.ts';
import {
  BODY_RADIUS,
  SCATTER_KINDS,
  SCATTER_STRIDE,
  chunkCandidates,
  clearOfFurniture,
  outranks,
  scatterChunk,
  type ScatterCandidate,
  type ScatterKind,
} from './scatter.ts';

interface Prop {
  readonly kind: ScatterKind;
  readonly x: number;
  readonly z: number;
  readonly body: number;
}

function propsOf(column: number, row: number): Prop[] {
  const scatter = scatterChunk(column, row, groundHeight);
  return SCATTER_KINDS.flatMap((kind) => {
    const found: Prop[] = [];
    const values = scatter[kind];
    for (let at = 0; at < values.length; at += SCATTER_STRIDE) {
      found.push({
        kind,
        x: values[at] ?? 0,
        z: values[at + 2] ?? 0,
        body: BODY_RADIUS[kind] * (values[at + 4] ?? 1),
      });
    }
    return found;
  });
}

// A block of chunks around the fenced farmland on the road to Village Pond: fields, groves,
// rocks, the fences, and the lamps of the outskirts.
const center = chunkAt(pointAlong(1, 585).x, pointAlong(1, 585).z);
const BLOCK: { column: number; row: number }[] = [];
for (let dc = -2; dc <= 2; dc += 1) {
  for (let dr = -2; dr <= 2; dr += 1)
    BLOCK.push({ column: center.column + dc, row: center.row + dr });
}

describe('scattered props', () => {
  const props = BLOCK.flatMap(({ column, row }) => propsOf(column, row));

  it('never stand in each other, across chunk edges too', () => {
    expect(props.length).toBeGreaterThan(500);
    let meetings = 0;
    for (let a = 0; a < props.length; a += 1) {
      const first = props[a];
      if (first === undefined) continue;
      for (let b = a + 1; b < props.length; b += 1) {
        const second = props[b];
        if (second === undefined) continue;
        const reach = first.body + second.body;
        if (Math.abs(first.x - second.x) >= reach || Math.abs(first.z - second.z) >= reach)
          continue;
        if (Math.hypot(first.x - second.x, first.z - second.z) < reach) meetings += 1;
      }
    }
    expect(meetings).toBe(0);
  }, 60_000);

  it('keep clear of the fences, lamp posts, and signs', () => {
    for (const prop of props) expect(clearOfFurniture(prop.x, prop.z, prop.body)).toBe(true);
  });

  it('only drop candidates: every prop is one of its chunk candidates', () => {
    const { column, row } = center;
    const candidates = chunkCandidates(column, row);
    for (const prop of propsOf(column, row)) {
      expect(
        candidates.some(
          (candidate) =>
            candidate.kind === prop.kind &&
            Math.abs(candidate.x - prop.x) < 1e-3 &&
            Math.abs(candidate.z - prop.z) < 1e-3,
        ),
      ).toBe(true);
    }
  });
});

describe('which of two meeting props stays', () => {
  const at = (kind: ScatterKind, scale: number, rank: number): ScatterCandidate => ({
    kind,
    x: 0,
    z: 0,
    heading: 0,
    scale,
    rank,
  });

  it('keeps the larger body, then the lower rank', () => {
    expect(outranks(at('rockLarge', 2, 0.9), at('broadleaf', 1.2, 0.1))).toBe(true);
    expect(outranks(at('broadleaf', 1.2, 0.1), at('rockLarge', 2, 0.9))).toBe(false);
    expect(outranks(at('bush', 1, 0.2), at('bush', 1, 0.7))).toBe(true);
    expect(outranks(at('bush', 1, 0.7), at('bush', 1, 0.2))).toBe(false);
  });
});
