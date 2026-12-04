import { useRef, type ForwardedRef } from 'react';

/**
 * Sets a forwarded ref by hand. Engine components create their PlayCanvas and Rapier objects in
 * layout effects (never during render) and hand them out at once, so a parent's own layout effect
 * of the same commit already reads them, as it read the objects of React Three Fiber.
 */
export function assignRef<T>(ref: ForwardedRef<T>, value: T): void {
  if (typeof ref === 'function') {
    assignedByCallback.set(ref, value);
    ref(value);
  } else if (ref !== null) ref.current = value;
}

/** What `assignRef` handed each callback ref last: a callback cannot be read back. */
const assignedByCallback = new WeakMap<object, unknown>();

/**
 * Clears a forwarded ref, but only while it still holds `value`. A resource released late (in a
 * microtask, `useRetained`) must not clear the ref its successor was already handed: under
 * StrictMode, and when deps change, the new body or collider is assigned before the old one goes.
 */
export function clearRef<T>(ref: ForwardedRef<T | null>, value: T): void {
  if (typeof ref === 'function') {
    if (assignedByCallback.get(ref) === value) assignRef<T | null>(ref, null);
  } else if (ref !== null && ref.current === value) ref.current = null;
}

/** True when two arrays hold the same elements, compared with `Object.is`. */
export function sameElements(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

/**
 * The first of a run of equal values: inline arrays such as `position={[0, 1, 0]}` keep their
 * identity across renders while their elements stay the same, so they can be effect dependencies.
 */
export function useStableArray<T extends readonly unknown[] | undefined>(value: T): T {
  const held = useRef(value);
  const current = held.current;
  const same =
    current === value ||
    (current !== undefined && value !== undefined && sameElements(current, value));
  if (!same) held.current = value;
  return same ? current : value;
}
