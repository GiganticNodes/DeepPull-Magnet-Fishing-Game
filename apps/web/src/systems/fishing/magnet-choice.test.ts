import { describe, expect, it } from 'vitest';

import { activeTool, nextTool } from './magnet-choice.ts';

describe('the magnet in use', () => {
  it('is the chosen one while usable, else the strongest usable one', () => {
    expect(activeTool([1, 3], 1)).toBe(1);
    expect(activeTool([1, 3], 2)).toBe(3);
    expect(activeTool([1, 3], undefined)).toBe(3);
    expect(activeTool([], 1)).toBeUndefined();
  });

  it('cycles round the usable magnets', () => {
    expect(nextTool([1, 3], 1)).toBe(3);
    expect(nextTool([1, 3], 3)).toBe(1);
    expect(nextTool([1, 3], undefined)).toBe(1);
    expect(nextTool([1], 1)).toBe(1);
    expect(nextTool([], 1)).toBeUndefined();
  });
});
