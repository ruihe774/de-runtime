// Stand-ins for the runtime's Safe* types (libs/core/core.d.ts): named Safe*, declared outside the lib.
declare class SafeMap<K = any, V = any> extends Map<K, V> {}
declare class SafeSet<T = any> extends Set<T> {}
declare class SafeArrayIterator<T> implements IterableIterator<T> {
  constructor(array: T[]);
  next(): IteratorResult<T>;
  [Symbol.iterator](): IterableIterator<T>;
}
