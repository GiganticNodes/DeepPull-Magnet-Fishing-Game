/**
 * Reads a list element that must exist. With `noUncheckedIndexedAccess` a plain
 * index read is `T | undefined`; this turns a broken invariant into an error
 * at the place where it happens instead of an `undefined` that travels on.
 */
export function itemAt<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`Index ${index} is outside a list of ${values.length} elements.`);
  }
  return value;
}
