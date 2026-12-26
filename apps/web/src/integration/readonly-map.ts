/** Expose map reads only; Object.freeze alone does not prevent Map.set. */
export function readonlyMap<K, V>(entries: Iterable<readonly [K, V]>): ReadonlyMap<K, V> {
  const map = new Map(entries);
  const result: ReadonlyMap<K, V> = Object.freeze({
    size: map.size,
    get: (key: K) => map.get(key), has: (key: K) => map.has(key),
    entries: () => map.entries(), keys: () => map.keys(), values: () => map.values(),
    [Symbol.iterator]: () => map[Symbol.iterator](),
    forEach: (callback: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown) =>
      map.forEach((value, key) => callback.call(thisArg, value, key, result)),
  });
  return result;
}
