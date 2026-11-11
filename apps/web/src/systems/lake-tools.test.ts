import { LAKES, cellIndex } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { scanWindow } from '../knowledge/signals.ts';
import { detectorOf, mapUse, scanPreview, scanState } from './lake-tools.ts';

const [POND, , , QUARRY] = LAKES;

describe('scanState', () => {
  it('offers nothing without a detector', () => {
    expect(scanState(0, 0, 0)).toEqual({ kind: 'none' });
  });

  it('is ready with a charge and empty without one', () => {
    expect(scanState(1, 2, 0)).toMatchObject({
      kind: 'ready',
      charges: 2,
      detector: { name: 'Pinpointer' },
    });
    expect(scanState(3, 0, 5_000)).toMatchObject({
      kind: 'empty',
      nextChargeAt: 5_000,
      detector: { name: 'Deep seeker', maxCharges: 3 },
    });
  });
});

describe('scanPreview', () => {
  it('covers the window of the owned level around the target', () => {
    const center = cellIndex(5, 5);
    expect(scanPreview(1, center)).toEqual(scanWindow(center, 1));
    expect(scanPreview(1, center)).toHaveLength(9);
    expect(scanPreview(2, center)).toHaveLength(25);
    expect(scanPreview(3, center)).toHaveLength(25);
  });

  it('is empty without a detector or a target', () => {
    expect(scanPreview(0, 13)).toEqual([]);
    expect(scanPreview(2, undefined)).toEqual([]);
    expect(detectorOf(4)).toBeUndefined();
  });
});

describe('mapUse', () => {
  it('offers a map only with a decrypted count above zero', () => {
    expect(mapUse(POND, undefined, 0, 1)).toEqual({ kind: 'none' });
    expect(mapUse(POND, 0n, 0, 1)).toEqual({ kind: 'none' });
    expect(mapUse(POND, 2n, 0, 1)).toEqual({ kind: 'ready', maps: 2n });
  });

  it('refuses the shared lake, a missing target, and a cell the cable does not reach', () => {
    expect(mapUse(QUARRY, 1n, 0, 3)).toEqual({ kind: 'sharedLake' });
    expect(mapUse(POND, 1n, undefined, 1)).toEqual({ kind: 'pickCell' });
    expect(mapUse(POND, 1n, cellIndex(5, 5), 2)).toEqual({ kind: 'outOfReach' });
    expect(mapUse(POND, 1n, cellIndex(5, 5), 3)).toEqual({ kind: 'ready', maps: 1n });
  });
});
