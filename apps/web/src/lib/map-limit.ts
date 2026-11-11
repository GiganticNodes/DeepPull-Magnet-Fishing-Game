/**
 * Maps every item with an async function, at most `limit` at a time, and keeps the order of
 * the items. A public RPC endpoint limits the request rate, so a long list of reads is spread
 * over a few lanes instead of being sent at once.
 */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  map: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (limit < 1) throw new RangeError('At least one read runs at a time.');
  const results = new Array<R>(items.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // `index` is below the length: the loop condition checked it before the increment.
      results[index] = await map(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}
