export function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStoredJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode, full storage, or disabled storage — the app still works
    // for the current visit thanks to in-memory state.
  }
}

export function readIdList(key: string): string[] {
  const value = readStoredJson<unknown>(key, []);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function writeIdList(key: string, ids: string[]): void {
  writeStoredJson(key, ids);
}
