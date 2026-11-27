// Local persistence. Same keys as the original app, so existing data carries over on the same site.
// With cloud sync on, this local copy is what the app reads and writes; the sync engine
// pushes changes to Supabase in the background and pulls changes from other devices.
import { defaultState, hydrate, migrateV1 } from './model';
import type { AppState } from './types';

const STORAGE_KEY = 'habit-tracker-v2';
const LEGACY_KEY = 'habit-tracker-v1';
const SYNC_KEY = 'habit-tracker-sync';

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return hydrate(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return migrateV1(JSON.parse(legacy));
  } catch (e) {
    console.warn('Could not load saved data', e);
  }
  return defaultState();
}

export function saveState(s: AppState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // storage full or blocked (private mode) — the app keeps working in memory
  }
}

// ---------- Sync bookkeeping ----------
/** Changes made on this device that haven't reached the cloud yet. */
export interface Outbox {
  habits: string[];        // habit ids added or edited
  deletedHabits: string[]; // habit ids deleted
  logs: string[];          // "YYYY-MM-DD|habitId" check-ins added, edited or cleared
  prefs: boolean;
}
export interface SyncMeta {
  userId: string | null;     // which account this device's data belongs to
  lastPulled: string | null; // server timestamp of the newest change already pulled
  lastSyncedAt: number | null;
  outbox: Outbox;
}

export const emptyOutbox = (): Outbox => ({ habits: [], deletedHabits: [], logs: [], prefs: false });
export const outboxSize = (o: Outbox) => o.habits.length + o.deletedHabits.length + o.logs.length + (o.prefs ? 1 : 0);
export const mergeOutbox = (a: Outbox, b: Outbox): Outbox => ({
  habits: [...new Set([...a.habits, ...b.habits])],
  deletedHabits: [...new Set([...a.deletedHabits, ...b.deletedHabits])],
  logs: [...new Set([...a.logs, ...b.logs])],
  prefs: a.prefs || b.prefs,
});

export function loadSyncMeta(): SyncMeta {
  const empty: SyncMeta = { userId: null, lastPulled: null, lastSyncedAt: null, outbox: emptyOutbox() };
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    if (raw) {
      const m = JSON.parse(raw) as Partial<SyncMeta>;
      return { ...empty, ...m, outbox: { ...emptyOutbox(), ...(m.outbox || {}) } };
    }
  } catch {}
  return empty;
}

export function saveSyncMeta(m: SyncMeta) {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(m));
  } catch {}
}

export function clearSyncMeta() {
  try {
    localStorage.removeItem(SYNC_KEY);
  } catch {}
}
