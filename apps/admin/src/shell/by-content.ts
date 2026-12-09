import { useState } from "react";

/**
 * `value` as first given while what it holds stays the same: for a hook that depends on an object
 * its caller makes anew on every render. Compared as JSON, so for small plain data only.
 */
export function useByContent<T>(value: T): T {
  const key = JSON.stringify(value ?? null);
  const [kept, setKept] = useState({ key, value });
  if (kept.key === key) return kept.value;
  setKept({ key, value });
  return value;
}
