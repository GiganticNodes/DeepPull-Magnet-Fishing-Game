import { describe, expect, it } from 'vitest';

import { markStale, mergeKnowledge, type CellKnowledge } from './cell-knowledge.ts';
import type { SignalKnowledge } from './signals.ts';
import type { StuckKnowledge } from './stuck.ts';

const STUCK: StuckKnowledge = {
  strain: 'heavy',
  bound: { aboveGrams: 2_000, atMostGrams: 25_000 },
  liftable: false,
  stale: false,
  at: 1_000,
};
const SIGNAL: SignalKnowledge = { value: 2, at: 1_100, stale: false };
const TREASURE = { lakeId: 1, cell: 9, at: 1_200 };

function knowledge(): Map<number, CellKnowledge> {
  return mergeKnowledge(
    new Map([[7, STUCK]]),
    new Map([
      [7, SIGNAL],
      [8, SIGNAL],
    ]),
    [TREASURE],
  );
}

describe('markStale', () => {
  it('marks the stuck object and the signal of the given cells only', () => {
    const marked = markStale(knowledge(), new Set([7]));
    expect(marked.get(7)?.stuck?.stale).toBe(true);
    expect(marked.get(7)?.signal?.stale).toBe(true);
    expect(marked.get(8)?.signal?.stale).toBe(false);
  });

  it('marks every cell, and leaves treasure marks alone', () => {
    const marked = markStale(knowledge(), 'all');
    expect(marked.get(8)?.signal?.stale).toBe(true);
    expect(marked.get(9)).toEqual({ treasure: TREASURE });
  });

  it('adds nothing a cell did not know', () => {
    const marked = markStale(knowledge(), 'all');
    expect(marked.get(8)?.stuck).toBeUndefined();
    expect(marked.size).toBe(3);
  });
});
