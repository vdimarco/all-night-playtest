/**
 * A deep copy of game state, read from outside: the game's code is not changed.
 * Objects keep their class (prototype) and their own properties, copied deep;
 * shared references stay shared, cycles stay cycles. Functions and module
 * namespaces are not state and are kept as they are. A value this cannot copy
 * (a Promise, a WeakMap, a timer) makes it throw, so a snapshot is never wrong
 * in silence.
 */
export function deepCopy<T>(value: T, memo: Map<unknown, unknown> = new Map()): T {
  if (value === null || typeof value !== "object") return value;
  const done = memo.get(value);
  if (done !== undefined) return done as T;
  return copyObject(value as object, memo) as T;
}

function copyObject(v: object, memo: Map<unknown, unknown>): object {
  const tag = Object.prototype.toString.call(v);
  if (tag === "[object Module]") return v;
  if (v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet || v instanceof WeakRef) throw new Error(`cannot copy a ${tag} in the game state`);
  if (Array.isArray(v)) return copyArray(v, memo);
  if (v instanceof Map) return copyMap(v, memo);
  if (v instanceof Set) return copySet(v, memo);
  if (ArrayBuffer.isView(v)) return copyView(v, memo);
  if (v instanceof Date) return remember(memo, v, new Date(v.getTime()));
  const out = remember(memo, v, Object.create(Object.getPrototypeOf(v)) as Record<PropertyKey, unknown>);
  for (const key of Reflect.ownKeys(v)) {
    const d = Object.getOwnPropertyDescriptor(v, key)!;
    if ("value" in d) d.value = deepCopy(d.value, memo);
    Object.defineProperty(out, key, d);
  }
  return out;
}

function remember<T>(memo: Map<unknown, unknown>, from: unknown, to: T): T {
  memo.set(from, to);
  return to;
}

function copyArray(v: unknown[], memo: Map<unknown, unknown>): unknown[] {
  const out = remember(memo, v, new Array<unknown>(v.length));
  for (let k = 0; k < v.length; k++) out[k] = deepCopy(v[k], memo);
  return out;
}

function copyMap(v: Map<unknown, unknown>, memo: Map<unknown, unknown>): Map<unknown, unknown> {
  const out = remember(memo, v, new Map<unknown, unknown>());
  for (const [k, x] of v) out.set(deepCopy(k, memo), deepCopy(x, memo));
  return out;
}

function copySet(v: Set<unknown>, memo: Map<unknown, unknown>): Set<unknown> {
  const out = remember(memo, v, new Set<unknown>());
  for (const x of v) out.add(deepCopy(x, memo));
  return out;
}

function copyView(v: ArrayBufferView, memo: Map<unknown, unknown>): ArrayBufferView {
  const ctor = v.constructor as new (b: ArrayBufferLike) => ArrayBufferView;
  return remember(memo, v, new ctor(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
}
