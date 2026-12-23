/**
 * Bounded concurrency: run `fn` over `items` with at most `limit` in flight, taking items in order, and resolve with
 * the results in the items' order. A rejection rejects the whole call, so a caller that wants every item tried
 * catches inside `fn`.
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const lane = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.max(0, Math.min(Math.floor(limit), items.length)) }, lane));
  return out;
}
