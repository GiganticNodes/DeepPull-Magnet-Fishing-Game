import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DependencyList,
  type RefObject,
} from 'react';

/**
 * A resource that lives as long as its component is mounted, through Suspense hides (ADR 0010).
 *
 * When a component that already shows suspends, React hides the content of the nearest Suspense
 * boundary: it runs the cleanups of every layout effect inside, keeps the state, and runs the
 * layout effects again when the content shows. Passive effects (`useEffect`) are not touched by
 * a hide. A physics world, a body, or an application freed in a layout cleanup is therefore
 * freed and built anew on every hide, and a component that renders its children only once such
 * a resource exists unmounts them, which ends the suspension, shows the content, builds the
 * resource, renders the children, and suspends again: an endless loop.
 *
 * So the resource is acquired in a layout effect (children's layout effects and the frame after
 * the commit see it), kept when a hide and a reveal run the layout effect again with the same
 * dependencies, and released from a passive cleanup on unmount. The release waits for a
 * microtask: React runs the passive cleanups of a removed tree from the parent down, so the
 * children, which may still hand bodies, colliders, or entities back to this resource, run their
 * own cleanups first. When the dependencies change, the old resource is released the same way
 * and a new one acquired.
 */
export class Retainer<T> {
  private held: { readonly value: T; readonly deps: readonly unknown[] } | null = null;

  /** The resource now held, or null before the first acquisition and after a release. */
  get value(): T | null {
    return this.held === null ? null : this.held.value;
  }

  /**
   * Keeps the held resource when `deps` match the ones it was acquired with; otherwise releases
   * it (deferred) and acquires a new one. Returns true when a new resource was acquired.
   */
  acquire(deps: readonly unknown[], create: () => T, release: (value: T) => void): boolean {
    const held = this.held;
    if (held !== null && sameDeps(held.deps, deps)) return false;
    if (held !== null) {
      this.held = null;
      deferRelease(held.value, release);
    }
    this.held = { value: create(), deps: [...deps] };
    return true;
  }

  /** Lets go of the resource; `release` runs after the current task's microtasks start. */
  release(release: (value: T) => void): void {
    const held = this.held;
    if (held === null) return;
    this.held = null;
    deferRelease(held.value, release);
  }
}

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function deferRelease<T>(value: T, release: (value: T) => void): void {
  queueMicrotask(() => {
    release(value);
  });
}

/**
 * Holds a resource for the lifetime of the component, surviving Suspense hides (see `Retainer`).
 * `create` runs in a layout effect whenever `deps` change (and once on mount); `release` runs in
 * a microtask after the component unmounts or the deps change. Returns a ref to the current
 * resource, null before the first layout effect and after unmount. `onAcquire` runs after every
 * new acquisition, in the same layout effect (for example to put the resource in React state).
 */
export function useRetained<T>(
  create: () => T,
  release: (value: T) => void,
  deps: DependencyList,
  onAcquire?: (value: T) => void,
): RefObject<T | null> {
  const [retainer] = useState(() => new Retainer<T>());
  const current = useRef<T | null>(null);
  const latest = useRef({ create, release, onAcquire });
  useLayoutEffect(() => {
    latest.current = { create, release, onAcquire };
  });

  useLayoutEffect(() => {
    const { create: make, release: free, onAcquire: acquired } = latest.current;
    const fresh = retainer.acquire(deps, make, free);
    current.current = retainer.value;
    if (fresh && acquired !== undefined && retainer.value !== null) acquired(retainer.value);
    // The deps are the caller's, checked by the caller's lint rule.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(
    () => () => {
      current.current = null;
      retainer.release(latest.current.release);
    },
    [retainer],
  );
  return current;
}
