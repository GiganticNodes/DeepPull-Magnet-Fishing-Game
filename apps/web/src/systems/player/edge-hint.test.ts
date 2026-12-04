import { describe, expect, it } from 'vitest';

import {
  EDGE_HINT_COOLDOWN_MS,
  EDGE_HINT_SHOW_MS,
  edgeHintText,
  nextEdgeHint,
} from './edge-hint.ts';

describe('the hint at the closed edge of a place', () => {
  it('names the place and what traveling there is for', () => {
    expect(edgeHintText(2)).toBe('Travel to Forest Lake from the map to fish there.');
    expect(edgeHintText(0)).toBe('Travel to Town from the map to shop there.');
    for (const place of [0, 1, 2, 3, 4] as const) expect(edgeHintText(place)).not.toMatch(/\u2014/);
  });

  it('shows once, then stays quiet for the same place while the player keeps pressing', () => {
    const last = new Map<0 | 1 | 2 | 3 | 4, number>();
    const first = nextEdgeHint(undefined, last, 2, 1_000);
    expect(first).toMatchObject({ place: 2, shownAt: 1_000 });
    if (first === undefined) return;
    last.set(2, first.shownAt);
    // Pressing on every step while it shows: the same hint.
    expect(nextEdgeHint(first, last, 2, 1_000 + EDGE_HINT_SHOW_MS - 1)).toBe(first);
    // After it went away, not again before the cool down.
    expect(nextEdgeHint(undefined, last, 2, 1_000 + EDGE_HINT_COOLDOWN_MS - 1)).toBeUndefined();
    expect(nextEdgeHint(undefined, last, 2, 1_000 + EDGE_HINT_COOLDOWN_MS)).toMatchObject({
      place: 2,
      shownAt: 1_000 + EDGE_HINT_COOLDOWN_MS,
    });
  });

  it('shows at once for another place', () => {
    const last = new Map<0 | 1 | 2 | 3 | 4, number>([[2, 1_000]]);
    const shown = { place: 2 as const, text: edgeHintText(2), shownAt: 1_000 };
    expect(nextEdgeHint(shown, last, 0, 1_500)).toMatchObject({ place: 0, shownAt: 1_500 });
  });
});
