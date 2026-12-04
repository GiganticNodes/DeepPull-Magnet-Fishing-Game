import { describe, expect, it } from 'vitest';

import { assignRef, clearRef } from './refs.ts';

describe('clearRef', () => {
  it('clears an object ref only while it holds the released value', () => {
    const ref: { current: string | null } = { current: null };
    assignRef(ref, 'old');
    assignRef(ref, 'new');
    // The old resource is released after its successor was handed out (StrictMode, new deps).
    clearRef(ref, 'old');
    expect(ref.current).toBe('new');
    clearRef(ref, 'new');
    expect(ref.current).toBeNull();
  });

  it('clears a callback ref only while it was last handed the released value', () => {
    const seen: (string | null)[] = [];
    const ref = (value: string | null): void => {
      seen.push(value);
    };
    assignRef(ref, 'old');
    assignRef(ref, 'new');
    clearRef(ref, 'old');
    expect(seen).toEqual(['old', 'new']);
    clearRef(ref, 'new');
    expect(seen).toEqual(['old', 'new', null]);
  });

  it('ignores a null ref', () => {
    expect(() => {
      clearRef<string>(null, 'value');
    }).not.toThrow();
  });
});
