import { useCallback, useSyncExternalStore } from 'react';

/** Local-only hearts for template cards (no backend yet). */

const KEY = 'oura-unlock.likes';
const listeners = new Set<() => void>();

function load(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

let liked = load();

function toggle(id: string) {
  const next = new Set(liked);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  liked = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Private mode or storage blocked: keep the in-memory state.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLikes() {
  const set = useSyncExternalStore(subscribe, () => liked);
  const isLiked = useCallback((id: string) => set.has(id), [set]);
  return { isLiked, toggle };
}
