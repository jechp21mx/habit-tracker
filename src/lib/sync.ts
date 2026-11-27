// Offline-first sync with Supabase.
//
// How it works:
// - The app always reads and writes the local copy (instant, works offline).
// - Every local change is recorded in an "outbox" (see recordChanges).
// - sync() first PULLS rows changed on the server since the last sync and merges them,
//   then PUSHES the outbox. If anything fails (offline), the outbox is kept and retried.
// - Conflicts: each habit, check-in and the prefs carry the device time of their last edit;
//   the newer edit wins ("last write wins"). Changes still waiting in the outbox always win.
import type { SupabaseClient } from '@supabase/supabase-js';
import { defaultState, normalizeHabit } from './model';
import type { AppState, Habit, Log, Prefs, RuleVersion } from './types';
import { confirmUploaded, emptyOutbox, loadSyncMeta, mergeOutbox, outboxSize, saveSyncMeta, type Outbox } from './storage';

export type SyncStatus = 'disabled' | 'signed-out' | 'syncing' | 'synced' | 'offline' | 'error';

// ---------- Change tracking ----------
const habitJSON = ({ updatedAt: _u, ...rest }: Habit) => JSON.stringify(rest);

/**
 * Compares two states, stamps edited habits/prefs with `now`, and returns what changed.
 * Mutates `next` (sets updatedAt / prefsUpdatedAt).
 */
export function recordChanges(prev: AppState, next: AppState, now = Date.now()): Outbox {
  const ob = emptyOutbox();
  const prevHabits = new Map(prev.habits.map(h => [h.id, h]));
  const nextIds = new Set<string>();
  for (const h of next.habits) {
    nextIds.add(h.id);
    const p = prevHabits.get(h.id);
    if (!p || habitJSON(p) !== habitJSON(h)) {
      h.updatedAt = now;
      ob.habits.push(h.id);
    }
  }
  for (const id of prevHabits.keys()) if (!nextIds.has(id)) ob.deletedHabits.push(id);

  for (const day of new Set([...Object.keys(prev.logs), ...Object.keys(next.logs)])) {
    const a = prev.logs[day] || {};
    const b = next.logs[day] || {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (ob.deletedHabits.includes(id)) continue;
      if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) ob.logs.push(`${day}|${id}`);
    }
  }

  if (JSON.stringify(prev.prefs) !== JSON.stringify(next.prefs)) {
    next.prefsUpdatedAt = now;
    ob.prefs = true;
  }
  return ob;
}

/** Everything on this device, for the first sync after signing in (the one-time import). */
export function everything(s: AppState): Outbox {
  return {
    habits: s.habits.map(h => h.id),
    deletedHabits: [],
    logs: Object.entries(s.logs).flatMap(([day, byId]) => Object.keys(byId).map(id => `${day}|${id}`)),
    prefs: s.prefsUpdatedAt != null,
  };
}

export function addToOutbox(delta: Outbox) {
  if (!outboxSize(delta)) return;
  const meta = loadSyncMeta();
  meta.outbox = mergeOutbox(meta.outbox, delta);
  saveSyncMeta(meta);
}

// ---------- Row mapping ----------
interface HabitRow {
  id: string; user_id: string; title: string; description: string; type: string; unit: string; step: number;
  color: string; icon: string; category: string; time_window: string; time: string; created_on: string;
  archived_on: string | null; sort_order: number; versions: RuleVersion[]; client_updated_at: number;
  shared?: boolean; updated_at?: string; deleted_at?: string | null;
}
interface LogRow {
  habit_id: string; date_key: string; user_id: string; value: number; completed: boolean; skipped: boolean;
  note: string; deleted: boolean; client_updated_at: number; updated_at?: string;
}
interface PrefsRow { user_id: string; prefs: Partial<Prefs>; client_updated_at: number; updated_at?: string }

const toHabitRow = (h: Habit, userId: string): HabitRow => ({
  id: h.id, user_id: userId, title: h.title, description: h.description, type: h.type, unit: h.unit, step: h.step,
  color: h.color, icon: h.icon, category: h.category, time_window: h.timeWindow, time: h.time,
  created_on: h.createdAt, archived_on: h.archivedAt, sort_order: h.order, versions: h.versions,
  client_updated_at: h.updatedAt ?? Date.now(), shared: h.shared, deleted_at: null,
});

export const fromHabitRow = (r: HabitRow): Habit => normalizeHabit({
  id: r.id, title: r.title, description: r.description, type: r.type as Habit['type'], unit: r.unit,
  step: Number(r.step), color: r.color, icon: r.icon, category: r.category,
  timeWindow: r.time_window as Habit['timeWindow'], time: r.time, createdAt: r.created_on,
  archivedAt: r.archived_on, order: r.sort_order, versions: r.versions, updatedAt: Number(r.client_updated_at),
  shared: !!r.shared,
});
export type { HabitRow };

const chunks = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
const later = (a: string, b: string) => (new Date(a).getTime() > new Date(b).getTime() ? a : b);

// ---------- Engine ----------
export class SyncEngine {
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private sb: SupabaseClient,
    private userId: string,
    private getState: () => AppState,
    private applyRemote: (s: AppState) => void,
    private onStatus: (status: SyncStatus, lastSyncedAt: number | null) => void,
  ) {}

  /** Sync soon (debounced), e.g. after a local edit. */
  schedule(delay = 1200) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), delay);
  }

  /** Pull then push. Concurrent calls are coalesced into one extra run. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        this.onStatus('syncing', loadSyncMeta().lastSyncedAt);
        try {
          await this.pull();
          await this.push();
          const meta = loadSyncMeta();
          meta.lastSyncedAt = Date.now();
          saveSyncMeta(meta);
          this.onStatus('synced', meta.lastSyncedAt);
        } catch (e) {
          console.warn('Sync failed', e);
          this.onStatus(navigator.onLine ? 'error' : 'offline', loadSyncMeta().lastSyncedAt);
          this.again = false;
        }
      } while (this.again);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  stop() {
    clearTimeout(this.timer);
  }

  // ----- Pull: server → this device -----
  private async pull() {
    const meta = loadSyncMeta();
    const since = meta.lastPulled ?? '1970-01-01T00:00:00Z';

    // Only this user's rows: friends' shared habits are readable too, but they don't belong in your own list
    const habitsRes = await this.sb.from('habits').select('*').eq('user_id', this.userId).gt('updated_at', since).order('updated_at');
    if (habitsRes.error) throw habitsRes.error;

    const logs: LogRow[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await this.sb.from('habit_logs').select('*').eq('user_id', this.userId).gt('updated_at', since).order('updated_at').range(from, from + 999);
      if (res.error) throw res.error;
      logs.push(...(res.data as LogRow[]));
      if (res.data.length < 1000) break;
    }

    const prefsRes = await this.sb.from('user_prefs').select('*').maybeSingle();
    if (prefsRes.error) throw prefsRes.error;

    const pending = loadSyncMeta().outbox; // local changes not yet pushed always win
    const s = structuredClone(this.getState());
    let changed = false;
    let newest = since;

    for (const r of habitsRes.data as HabitRow[]) {
      newest = later(newest, r.updated_at!);
      if (pending.habits.includes(r.id) || pending.deletedHabits.includes(r.id)) continue;
      const i = s.habits.findIndex(h => h.id === r.id);
      const remoteTime = Number(r.client_updated_at) || 0;
      if (r.deleted_at) {
        if (i >= 0) {
          s.habits.splice(i, 1);
          for (const day of Object.keys(s.logs)) {
            delete s.logs[day][r.id];
            if (!Object.keys(s.logs[day]).length) delete s.logs[day];
          }
          changed = true;
        }
        continue;
      }
      if (i < 0) { s.habits.push(fromHabitRow(r)); changed = true; }
      else if ((s.habits[i].updatedAt ?? 0) < remoteTime) { s.habits[i] = fromHabitRow(r); changed = true; }
    }

    for (const r of logs) {
      newest = later(newest, r.updated_at!);
      const k = `${r.date_key}|${r.habit_id}`;
      if (pending.logs.includes(k) || !s.habits.some(h => h.id === r.habit_id)) continue;
      const local = s.logs[r.date_key]?.[r.habit_id];
      const remoteTime = Number(r.client_updated_at) || 0;
      if (local && local.updatedAt >= remoteTime) continue;
      if (r.deleted) {
        if (local) {
          delete s.logs[r.date_key][r.habit_id];
          if (!Object.keys(s.logs[r.date_key]).length) delete s.logs[r.date_key];
          changed = true;
        }
        continue;
      }
      const log: Log = { value: Number(r.value), completed: r.completed, skipped: r.skipped, note: r.note || '', updatedAt: remoteTime };
      (s.logs[r.date_key] ||= {})[r.habit_id] = log;
      changed = true;
    }

    const pr = prefsRes.data as PrefsRow | null;
    if (pr && !pending.prefs && (s.prefsUpdatedAt ?? 0) < Number(pr.client_updated_at)) {
      s.prefs = { ...defaultState().prefs, ...pr.prefs };
      s.prefsUpdatedAt = Number(pr.client_updated_at);
      changed = true;
    }

    if (changed) this.applyRemote(s);
    const m = loadSyncMeta();
    m.lastPulled = newest;
    saveSyncMeta(m);
  }

  // ----- Push: this device → server -----
  private async push() {
    // Upload a snapshot of the outbox. It stays saved on the device until the server confirms,
    // so closing the app mid-upload never loses a change.
    const ob = loadSyncMeta().outbox;
    if (!outboxSize(ob)) return;

    {
      const s = this.getState();
      const exists = (id: string) => s.habits.some(h => h.id === id);

      const habitRows = ob.habits.map(id => s.habits.find(h => h.id === id)).filter((h): h is Habit => !!h).map(h => toHabitRow(h, this.userId));
      for (const part of chunks(habitRows, 200)) {
        const { error } = await this.sb.from('habits').upsert(part);
        if (error) throw error;
      }

      const deleted = ob.deletedHabits.filter(id => !exists(id));
      if (deleted.length) {
        const del = await this.sb.from('habit_logs').delete().in('habit_id', deleted);
        if (del.error) throw del.error;
        const { error } = await this.sb.from('habits')
          .update({ deleted_at: new Date().toISOString(), client_updated_at: Date.now() })
          .in('id', deleted);
        if (error) throw error;
      }

      const logRows: LogRow[] = [];
      for (const k of ob.logs) {
        const [day, id] = k.split('|');
        if (!exists(id)) continue;
        const l = s.logs[day]?.[id];
        logRows.push(l
          ? { habit_id: id, date_key: day, user_id: this.userId, value: l.value, completed: l.completed, skipped: l.skipped, note: l.note, deleted: false, client_updated_at: l.updatedAt }
          : { habit_id: id, date_key: day, user_id: this.userId, value: 0, completed: false, skipped: false, note: '', deleted: true, client_updated_at: Date.now() });
      }
      for (const part of chunks(logRows, 500)) {
        const { error } = await this.sb.from('habit_logs').upsert(part, { onConflict: 'habit_id,date_key' });
        if (error) throw error;
      }

      if (ob.prefs) {
        const row: PrefsRow = { user_id: this.userId, prefs: s.prefs, client_updated_at: s.prefsUpdatedAt ?? Date.now() };
        const { error } = await this.sb.from('user_prefs').upsert(row);
        if (error) throw error;
      }
    }
    // Success: clear what was sent (anything edited again meanwhile stays queued)
    const m = loadSyncMeta();
    m.outbox = confirmUploaded(m.outbox, ob);
    saveSyncMeta(m);
  }
}
