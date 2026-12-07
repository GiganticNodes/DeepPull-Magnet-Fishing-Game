import { afterEach, describe, expect, it } from 'vitest';

import { shoreFocusOf, useShoreStore } from './shore-watch.ts';

/** Bug 138: the focus of the fish prompt carries the reason no cast can go from there. */

afterEach(() => {
  useShoreStore.setState({ focus: undefined });
});

describe('the shore focus', () => {
  it('names the lake and the spot of a cast, and the reason of a hold', () => {
    expect(shoreFocusOf(undefined)).toBeUndefined();
    const stance = { x: 1, y: 0, z: 2, heading: 0 };
    expect(shoreFocusOf({ kind: 'cast', spot: { lakeId: 1, stance, atSpot: true } })).toEqual({
      lakeId: 1,
      atSpot: true,
    });
    expect(shoreFocusOf({ kind: 'hold', lakeId: 3, hold: { kind: 'wet' } })).toEqual({
      lakeId: 3,
      atSpot: false,
      hold: { kind: 'wet' },
    });
  });

  it('changes the store only when what the prompt says changes', () => {
    const { setFocus } = useShoreStore.getState();
    setFocus({ lakeId: 3, atSpot: false, hold: { kind: 'far', meters: 35, side: 'left' } });
    const first = useShoreStore.getState().focus;
    setFocus({ lakeId: 3, atSpot: false, hold: { kind: 'far', meters: 35, side: 'left' } });
    expect(useShoreStore.getState().focus).toBe(first);
    setFocus({ lakeId: 3, atSpot: false, hold: { kind: 'far', meters: 30, side: 'left' } });
    expect(useShoreStore.getState().focus).not.toBe(first);
    setFocus({ lakeId: 3, atSpot: false });
    expect(useShoreStore.getState().focus?.hold).toBeUndefined();
    setFocus({ lakeId: 3, atSpot: false, hold: { kind: 'wet' } });
    expect(useShoreStore.getState().focus?.hold).toEqual({ kind: 'wet' });
  });
});
