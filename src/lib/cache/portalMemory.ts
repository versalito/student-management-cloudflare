/** Short-lived per-tab display data. Never used for authorization or writes. */
const pages = new Map<string, { expires: number; value: unknown }>();
let epoch = 0;
export function resetPortalMemory() {
  epoch++;
  pages.clear();
}
export function memoryEpoch() { return epoch; }
export function remember(key: string, value: unknown, ttl: number) {
  if (typeof window === 'undefined' || ttl <= 0) return;
  pages.delete(key);
  if (pages.size >= 24) pages.delete(pages.keys().next().value!);
  pages.set(key, { value, expires: Date.now() + ttl });
}
export function recall<T>(key: string): T | undefined {
  const item = pages.get(key);
  if (item && item.expires > Date.now()) return item.value as T;
  pages.delete(key);
}

// Memory only. Never persist search text, student names or filters in browser storage.
export const values = new Map<string, unknown>();
export function clearPageState() {
  values.clear();
}
