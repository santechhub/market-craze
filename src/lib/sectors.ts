import { useSyncExternalStore } from "react";
import { CATEGORIES } from "./categories";

// Which sectors the home page shows, remembered on the device. Starts with AI and Cyber Security;
// the rest load only once picked, which keeps calls to the free price sources down.
const KEY = "mc.sectors.v1";
export const DEFAULT_SECTORS = ["ai", "cyber"];
const ALL = CATEGORIES.map((c) => c.id);
const listeners = new Set<() => void>();

// Keep the app's own order, whatever order they were tapped in.
const tidy = (ids: string[]) => ALL.filter((id) => ids.includes(id));

let current: string[] = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (Array.isArray(saved)) {
      const ids = tidy(saved);
      if (ids.length) return ids;
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_SECTORS;
})();

export const getSectors = () => current;

export function toggleSector(id: string) {
  const next = current.includes(id) ? current.filter((c) => c !== id) : tidy([...current, id]);
  if (!next.length) return; // always show at least one sector
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useSectors() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
