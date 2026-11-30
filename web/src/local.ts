import { useCallback, useSyncExternalStore } from 'react';

/**
 * Small per-browser stores for things the bridge doesn't keep (no backend yet):
 * saved (bookmarked) community posts, "shared to community" flags, follows,
 * and the profile name shown in greetings. Storage failures fall back to memory.
 */

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: keep in memory only */
  }
}

function createSet(key: string) {
  let value = new Set<string>(read<string[]>(key, []).filter((x) => typeof x === 'string'));
  const listeners = new Set<() => void>();
  const set = (id: string, on: boolean) => {
    if (value.has(id) === on) return;
    const next = new Set(value);
    if (on) next.add(id);
    else next.delete(id);
    value = next;
    write(key, [...next]);
    listeners.forEach((l) => l());
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  return function useSet() {
    const v = useSyncExternalStore(subscribe, () => value);
    const has = useCallback((id: string) => v.has(id), [v]);
    const toggle = useCallback((id: string) => set(id, !value.has(id)), []);
    return { ids: v, has, set, toggle };
  };
}

/** Community posts the user bookmarked (저장). */
export const useSaved = createSet('oura-unlock.saved');
/** Modes the user marked "커뮤니티에 공유" (UI only: nothing is uploaded). */
export const useShared = createSet('oura-unlock.shared');
/** Followed community handles (UI only). */
export const useFollows = createSet('oura-unlock.follows');

export interface Profile {
  name: string;
  handle: string;
}

const PROFILE_KEY = 'oura-unlock.profile';
/** The design's demo persona until the user edits it. */
const DEFAULT_PROFILE: Profile = { name: '현서', handle: 'hyeonseo' };
let profile: Profile = { ...DEFAULT_PROFILE, ...read<Partial<Profile>>(PROFILE_KEY, {}) };
const profileListeners = new Set<() => void>();

export function useProfile() {
  const p = useSyncExternalStore(
    (l) => {
      profileListeners.add(l);
      return () => profileListeners.delete(l);
    },
    () => profile,
  );
  const update = useCallback((next: Partial<Profile>) => {
    profile = { ...profile, ...next };
    write(PROFILE_KEY, profile);
    profileListeners.forEach((l) => l());
  }, []);
  return { profile: p, update };
}
