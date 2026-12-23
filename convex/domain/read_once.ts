/** Shares each read within one query or mutation, including reads still in flight. */
export function readOnce<Key, Value>(read: (key: Key) => Promise<Value>) {
  const reads = new Map<Key, Promise<Value>>();
  return (key: Key) => {
    let value = reads.get(key);
    if (!value) reads.set(key, value = read(key));
    return value;
  };
}
