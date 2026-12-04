import { act } from '@testing-library/react';
import { StrictMode, Suspense, use, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';

import { Retainer, useRetained } from './retained.ts';

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Retainer', () => {
  it('keeps the resource for equal deps and replaces it for new ones, releasing later', async () => {
    const retainer = new Retainer<string>();
    const released: string[] = [];
    let made = 0;
    const make = (): string => `r${++made}`;
    const free = (value: string): void => {
      released.push(value);
    };
    expect(retainer.acquire([1], make, free)).toBe(true);
    expect(retainer.acquire([1], make, free)).toBe(false);
    expect(retainer.value).toBe('r1');
    expect(retainer.acquire([2], make, free)).toBe(true);
    expect(retainer.value).toBe('r2');
    // The old resource goes in a microtask, after the cleanups of the current flush.
    expect(released).toEqual([]);
    await Promise.resolve();
    expect(released).toEqual(['r1']);
    retainer.release(free);
    expect(retainer.value).toBeNull();
    await Promise.resolve();
    expect(released).toEqual(['r1', 'r2']);
  });
});

describe('useRetained', () => {
  it('survives a Suspense hide, holds one resource under StrictMode, and frees it on unmount', async () => {
    const live = new Set<number>();
    let made = 0;
    let suspend: (promise: Promise<void> | undefined) => void = () => undefined;

    function Holder() {
      useRetained(
        () => {
          made += 1;
          live.add(made);
          return made;
        },
        (value) => {
          live.delete(value);
        },
        [],
      );
      return null;
    }
    function Loader() {
      const [promise, setPromise] = useState<Promise<void> | undefined>(undefined);
      suspend = setPromise;
      if (promise !== undefined) use(promise);
      return null;
    }

    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(
        <StrictMode>
          <Suspense fallback={null}>
            <Holder />
            <Loader />
          </Suspense>
        </StrictMode>,
      );
      await Promise.resolve();
    });
    await settle();
    expect(live.size).toBe(1);
    const before = made;

    let finish: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    act(() => {
      suspend(pending);
    });
    await settle();
    await act(async () => {
      finish();
      await pending;
    });
    await settle();
    expect(made).toBe(before);
    expect(live.size).toBe(1);

    act(() => {
      root.unmount();
    });
    await settle();
    expect(live.size).toBe(0);
  });
});
