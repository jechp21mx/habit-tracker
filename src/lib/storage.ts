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
  /** Change counter per item, so an upload only clears what it actually sent (see confirmUploaded) */
  revs?: Record<string, number>;
  rev?: number;
}
export interface SyncMeta {
  userId: string | null;     // which account this device's data belongs to
  lastPulled: string | null; // server timestamp of the newest change already pulled
  lastSyncedAt: number | null;
  outbox: Outbox;
}

export const emptyOutbox = (): Outbox => ({ habits: [], deletedHabits: [], logs: [], prefs: false });
export const outboxSize = (o: Outbox) => o.habits.length + o.deletedHabits.length + o.logs.length + (o.prefs ? 1 : 0);
const keysOf = (o: Outbox) => [
  ...o.habits.map(id => `h:${id}`),
  ...o.deletedHabits.map(id => `d:${id}`),
  ...o.logs.map(k => `l:${k}`),
  ...(o.prefs ? ['p'] : []),
];

/** Adds `delta` to the outbox and stamps each changed item with a new change number. */
export const mergeOutbox = (a: Outbox, delta: Outbox): Outbox => {
  const rev = (a.rev ?? 0) + 1;
  const revs = { ...(a.revs ?? {}) };
  for (const k of keysOf(delta)) revs[k] = rev;
  return {
    habits: [...new Set([...a.habits, ...delta.habits])],
    deletedHabits: [...new Set([...a.deletedHabits, ...delta.deletedHabits])],
    logs: [...new Set([...a.logs, ...delta.logs])],
    prefs: a.prefs || delta.prefs,
    revs,
    rev,
  };
};

/**
 * After a successful upload of `sent`, removes those items from `current`, except ones that
 * changed again while the upload was running (their change number is newer), so nothing is lost.
 */
export const confirmUploaded = (current: Outbox, sent: Outbox): Outbox => {
  const revs = { ...(current.revs ?? {}) };
  const done = (k: string) => (current.revs?.[k] ?? 0) <= (sent.revs?.[k] ?? 0);
  const keep = (prefix: string) => (x: string) => {
    const k = `${prefix}:${x}`;
    if (!done(k)) return true;
    delete revs[k];
    return false;
  };
  const sentHabits = new Set(sent.habits), sentDeleted = new Set(sent.deletedHabits), sentLogs = new Set(sent.logs);
  const prefsDone = sent.prefs && done('p');
  if (prefsDone) delete revs.p;
  return {
    habits: current.habits.filter(x => !sentHabits.has(x) || keep('h')(x)),
    deletedHabits: current.deletedHabits.filter(x => !sentDeleted.has(x) || keep('d')(x)),
    logs: current.logs.filter(x => !sentLogs.has(x) || keep('l')(x)),
    prefs: current.prefs && !prefsDone,
    revs,
    rev: current.rev,
  };
};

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
