import { useRef, type ForwardedRef } from 'react';

/**
 * Sets a forwarded ref by hand. Engine components create their PlayCanvas and Rapier objects in
 * layout effects (never during render) and hand them out at once, so a parent's own layout effect
 * of the same commit already reads them, as it read the objects of React Three Fiber.
 */
export function assignRef<T>(ref: ForwardedRef<T>, value: T): void {
  if (typeof ref === 'function') ref(value);
  else if (ref !== null) ref.current = value;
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
