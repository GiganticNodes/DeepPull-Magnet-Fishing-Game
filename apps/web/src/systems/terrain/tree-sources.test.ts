import { describe, expect, it } from 'vitest';

import { SCATTER_STRIDE } from './scatter.ts';
import {
  placedTrees,
  placedTreesVersion,
  registerTrees,
  treeKindOfSlot,
  treePlacements,
} from './tree-sources.ts';

describe('placed trees', () => {
  it('name the scattered tree kinds of the tree slots only', () => {
    expect(treeKindOfSlot('tree-broadleaf')).toBe('broadleaf');
    expect(treeKindOfSlot('tree-conifer')).toBe('conifer');
    expect(treeKindOfSlot('tree-palm')).toBe('palm');
    expect(treeKindOfSlot('birch-tree')).toBeUndefined();
    expect(treeKindOfSlot('bush')).toBeUndefined();
  });

  it('lay trees out like the scatter, at rank 0 so every density keeps them', () => {
    const props = treePlacements([{ x: 1, y: 2, z: 3, heading: 0.5, scale: 1.2 }]);
    expect(props).toHaveLength(SCATTER_STRIDE);
    expect([...props]).toEqual([1, 2, 3, 0.5, Math.fround(1.2), 0]);
  });

  it('come and go with their source, and count every change', () => {
    const before = placedTreesVersion();
    const props = treePlacements([{ x: 0, y: 0, z: 0, heading: 0, scale: 1 }]);
    const release = registerTrees('test:a', 'conifer', props);
    expect(placedTrees('conifer')).toContain(props);
    expect(placedTrees('broadleaf')).not.toContain(props);
    expect(placedTreesVersion()).toBeGreaterThan(before);
    // A source registered again under the same id replaces the first; the old release is void.
    const again = treePlacements([]);
    const releaseAgain = registerTrees('test:a', 'conifer', again);
    release();
    expect(placedTrees('conifer')).toContain(again);
    releaseAgain();
    expect(placedTrees('conifer')).not.toContain(again);
  });
});
