/**
 * `localStorage` and `sessionStorage` behind a guard. Both throw in the editor's sandboxed frame
 * and in some private modes, on access and on every call. A value that cannot be
 * stored is kept in memory instead, so a choice still holds until the page goes away.
 */
export type StoreName = "local" | "session";

const memory: Record<StoreName, Map<string, string>> = { local: new Map(), session: new Map() };

function area(name: StoreName): Storage | null {
  try {
    return (name === "local" ? globalThis.localStorage : globalThis.sessionStorage) ?? null;
  } catch {
    return null;
  }
}

export function read(name: StoreName, key: string): string | null {
  try {
    const value = area(name)?.getItem(key);
    if (typeof value === "string") return value;
  } catch {
    // Fall through to memory.
  }
  return memory[name].get(key) ?? null;
}

export function write(name: StoreName, key: string, value: string): void {
  memory[name].set(key, value);
  try {
    area(name)?.setItem(key, value);
  } catch {
    // Memory holds it.
  }
}

export function remove(name: StoreName, key: string): void {
  memory[name].delete(key);
  try {
    area(name)?.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

export function readJson(name: StoreName, key: string): unknown {
  try {
    return JSON.parse(read(name, key) ?? "null");
  } catch {
    return null;
  }
}

/** For tests: forget what memory holds. */
export function forget(): void {
  memory.local.clear();
  memory.session.clear();
}
