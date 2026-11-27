// Domain logic: schedules, completion rules and consistency stats.
// Pure functions over AppState so they can be reused later on the server (Supabase sync).
import { addDays, diffDays, parseKey, sameDay, toKey, today, todayKey, uid, windowFor, fmtNum } from './dates';
import type { AppState, Habit, HabitTemplate, HabitType, Log, RuleVersion, Schedule, TimeWindow } from './types';

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
export const COLORS = ['#3d6bff', '#1f9d6b', '#e0533d', '#e09b2d', '#8a5cd1', '#1aa3b3', '#d1497f', '#6b6f76'];
export const WINDOWS: { id: TimeWindow; label: string }[] = [
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
  { id: 'anytime', label: 'Anytime' },
];
export const TYPE_INFO: Record<HabitType, { label: string; hint: string }> = {
  boolean: { label: 'Check', hint: 'Done or not done. One tap.' },
  quantitative: { label: 'Amount', hint: 'Reach a daily target like 2000 ml or 20 pages. Partial progress is saved.' },
  timer: { label: 'Timer', hint: 'Run the built-in timer. It logs itself when time is up.' },
  limit: { label: 'Limit', hint: 'Stay at or under a cap, like max 2 coffees. Log each one as it happens.' },
};
export const TEMPLATES: HabitTemplate[] = [
  { icon: '💧', title: 'Drink water', type: 'quantitative', target: 2000, unit: 'ml', step: 250, timeWindow: 'anytime', category: 'Health' },
  { icon: '🧘', title: 'Meditate', type: 'timer', target: 15, unit: 'min', timeWindow: 'morning', category: 'Mind' },
  { icon: '📖', title: 'Read', type: 'quantitative', target: 20, unit: 'pages', step: 5, timeWindow: 'evening', category: 'Mind' },
  { icon: '🏋️', title: 'Workout', type: 'boolean', schedule: { kind: 'weekly', times: 3 }, timeWindow: 'anytime', category: 'Health' },
  { icon: '☕', title: 'Coffee', type: 'limit', target: 2, unit: 'cups', step: 1, timeWindow: 'anytime', category: 'Health' },
  { icon: '🦷', title: 'Floss', type: 'boolean', timeWindow: 'evening', category: 'Health' },
];

// ---------- State shape ----------
export function defaultState(): AppState {
  return {
    version: 2,
    prefs: {
      weekStart: 1, haptics: true, sound: false,
      reminders: false, quietStart: '22:00', quietEnd: '07:00',
      vacation: null, vacationRanges: [],
    },
    habits: [],
    logs: {},
  };
}

export function normalizeHabit(h: Partial<Habit> & Record<string, unknown>): Habit {
  const created = (h.createdAt as string) || todayKey();
  const versions = Array.isArray(h.versions) && h.versions.length
    ? [...(h.versions as RuleVersion[])].sort((a, b) => a.from.localeCompare(b.from))
    : [{ from: created, schedule: { kind: 'days', days: [...ALL_DAYS] } as Schedule, target: 1 }];
  return {
    id: h.id || uid(),
    title: h.title || 'Untitled',
    description: h.description || '',
    type: h.type && TYPE_INFO[h.type] ? h.type : 'boolean',
    unit: h.unit || '',
    step: Number(h.step) || 1,
    color: h.color || COLORS[0],
    icon: h.icon || '',
    category: h.category || '',
    timeWindow: h.timeWindow || windowFor(h.time || ''),
    time: h.time || '',
    createdAt: created,
    archivedAt: h.archivedAt || null,
    order: h.order ?? 0,
    versions,
    shared: !!h.shared,
    ...(typeof h.updatedAt === 'number' ? { updatedAt: h.updatedAt } : {}),
  };
}

interface V1State {
  habits?: { id: string; name: string; details?: string; time?: string; color: string; createdAt: string; days: number[] }[];
  completions?: Record<string, string[]>;
}

/** Data from the very first version of the app (habits + completions). */
export function migrateV1(v1: V1State): AppState {
  const s = defaultState();
  (v1.habits || []).forEach((h, i) => {
    s.habits.push(normalizeHabit({
      id: h.id, title: h.name, description: h.details, time: h.time, color: h.color,
      createdAt: h.createdAt, order: i,
      versions: [{ from: h.createdAt, schedule: { kind: 'days', days: h.days }, target: 1 }],
    }));
  });
  for (const [key, ids] of Object.entries(v1.completions || {})) {
    s.logs[key] = {};
    for (const id of ids) s.logs[key][id] = { value: 1, completed: true, skipped: false, note: '', updatedAt: Date.now() };
  }
  return s;
}

export function hydrate(raw: Partial<AppState>): AppState {
  const d = defaultState();
  return {
    version: 2,
    prefs: { ...d.prefs, ...(raw.prefs || {}) },
    habits: (raw.habits || []).map(h => normalizeHabit(h as Habit & Record<string, unknown>)),
    logs: raw.logs || {},
    ...(typeof raw.prefsUpdatedAt === 'number' ? { prefsUpdatedAt: raw.prefsUpdatedAt } : {}),
  };
}

// ---------- Basics ----------
export const startOfWeek = (s: AppState, d: Date) => addDays(d, -((d.getDay() - s.prefs.weekStart + 7) % 7));
export const weekOrder = (s: AppState) => ALL_DAYS.map(i => (i + s.prefs.weekStart) % 7);
export const byOrder = (a: Habit, b: Habit) => a.order - b.order;
export const activeHabits = (s: AppState) => s.habits.filter(h => !h.archivedAt).sort(byOrder);
export const findHabit = (s: AppState, id: string) => s.habits.find(h => h.id === id);

/** The rule in effect on a given day, or null before the habit started. */
export function rule(h: Habit, key: string): RuleVersion | null {
  let r: RuleVersion | null = null;
  for (const v of h.versions) {
    if (v.from <= key) r = v;
    else break;
  }
  return r;
}
export const currentRule = (h: Habit) => rule(h, todayKey()) || h.versions[h.versions.length - 1];

export const getLog = (s: AppState, key: string, id: string): Log | undefined => s.logs[key]?.[id];

/** Mutates `s`. Removes empty logs so storage stays small. */
export function setLog(s: AppState, key: string, id: string, patch: Partial<Log>) {
  const day = s.logs[key] || (s.logs[key] = {});
  const base: Log = day[id] ?? { value: 0, completed: false, skipped: false, note: '', updatedAt: 0 };
  const l: Log = { ...base, ...patch, updatedAt: Date.now() };
  if (!l.value && !l.completed && !l.skipped && !l.note) delete day[id];
  else day[id] = l;
  if (!Object.keys(day).length) delete s.logs[key];
}

// ---------- Completion ----------
export function isDone(s: AppState, h: Habit, key: string) {
  const r = rule(h, key);
  if (!r) return false;
  const l = getLog(s, key, h.id);
  const v = l?.value || 0;
  switch (h.type) {
    case 'boolean': return !!l?.completed;
    case 'quantitative': return v >= r.target;
    case 'timer': return v >= r.target || !!l?.completed;
    case 'limit': return v <= r.target;
  }
}
export const isOver = (s: AppState, h: Habit, key: string) =>
  h.type === 'limit' && (getLog(s, key, h.id)?.value || 0) > (rule(h, key)?.target ?? Infinity);

export function isVacation(s: AppState, key: string) {
  const p = s.prefs;
  if (p.vacation && key >= p.vacation.from) return true;
  return p.vacationRanges.some(r => key >= r.from && key <= r.to);
}

export function weekCount(s: AppState, h: Habit, date: Date) {
  const start = startOfWeek(s, date);
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const k = toKey(addDays(start, i));
    if (getLog(s, k, h.id) && isDone(s, h, k)) n++;
  }
  return n;
}

// ---------- Scheduling ----------
/** Fixed schedules (weekdays / every N days). Weekly quotas are handled in dueOn. */
export function isFixedScheduled(h: Habit, date: Date) {
  const key = toKey(date);
  const r = rule(h, key);
  if (!r || (h.archivedAt && h.archivedAt <= key)) return false;
  const sc = r.schedule;
  if (sc.kind === 'days') return sc.days.includes(date.getDay());
  if (sc.kind === 'interval') {
    const n = diffDays(sc.anchor || r.from, key);
    return n >= 0 && n % sc.every === 0;
  }
  return false;
}

/** Should this habit show up on this day? */
export function dueOn(s: AppState, h: Habit, date: Date) {
  const key = toKey(date);
  const r = rule(h, key);
  if (!r || (h.archivedAt && h.archivedAt <= key)) return false;
  if (r.schedule.kind !== 'weekly') return isFixedScheduled(h, date);
  if (getLog(s, key, h.id) && isDone(s, h, key)) return true;
  if (date < today()) return false; // missed quota days never count against you
  return weekCount(s, h, date) < r.schedule.times;
}

export function dayStats(s: AppState, date: Date) {
  const key = toKey(date);
  if (isVacation(s, key)) return { due: 0, done: 0, vac: true };
  let due = 0, done = 0;
  for (const h of s.habits) {
    if (!dueOn(s, h, date) || getLog(s, key, h.id)?.skipped) continue;
    due++;
    if (isDone(s, h, key)) done++;
  }
  return { due, done, vac: false };
}

// ---------- Consistency ----------
/** Rolling consistency over `days`. Skips, vacation and "today, not done yet" don't count against you. */
export function habitRate(s: AppState, h: Habit, days: number, end = today()) {
  const endKey = toKey(end);
  const tKey = todayKey();
  const r = rule(h, endKey);
  if (!r) return null;
  let ok = 0, opp = 0;
  if (r.schedule.kind === 'weekly') {
    const weeks = Math.max(1, Math.round(days / 7));
    let ws = startOfWeek(s, end);
    for (let w = 0; w < weeks; w++, ws = addDays(ws, -7)) {
      const weKey = toKey(addDays(ws, 6));
      if (weKey < h.createdAt) break;
      const wr = rule(h, weKey) || r;
      const times = wr.schedule.kind === 'weekly' ? wr.schedule.times : r.schedule.times;
      const done = weekCount(s, h, ws);
      const expected = weKey >= tKey ? Math.min(times, done) : times;
      opp += expected;
      ok += Math.min(done, expected);
    }
  } else {
    for (let i = 0; i < days; i++) {
      const d = addDays(end, -i);
      const k = toKey(d);
      if (k > tKey || !isFixedScheduled(h, d) || isVacation(s, k) || getLog(s, k, h.id)?.skipped) continue;
      const done = isDone(s, h, k);
      if (k === tKey && !done) continue;
      opp++;
      if (done) ok++;
    }
  }
  return opp ? { ok, opp, rate: ok / opp } : null;
}

export function overallRate(s: AppState, days: number, end = today()) {
  let ok = 0, opp = 0;
  for (const h of s.habits) {
    const r = habitRate(s, h, days, end);
    if (r) { ok += r.ok; opp += r.opp; }
  }
  return opp ? ok / opp : null;
}

export function bestWeekday(s: AppState) {
  const agg = ALL_DAYS.map(() => ({ done: 0, due: 0 }));
  for (let i = 1; i <= 56; i++) {
    const d = addDays(today(), -i);
    const st = dayStats(s, d);
    agg[d.getDay()].done += st.done;
    agg[d.getDay()].due += st.due;
  }
  let best: { day: number; rate: number } | null = null;
  agg.forEach((a, day) => {
    if (a.due < 3) return;
    const rate = a.done / a.due;
    if (!best || rate > best.rate) best = { day, rate };
  });
  return best as { day: number; rate: number } | null;
}

export type DayStatus = 'off' | 'vac' | 'skip' | 'done' | 'pending' | 'miss';
export function dayStatus(s: AppState, h: Habit, d: Date): DayStatus {
  const k = toKey(d);
  const r = rule(h, k);
  if (d > today() || !r) return 'off';
  if (isVacation(s, k)) return 'vac';
  if (getLog(s, k, h.id)?.skipped) return 'skip';
  if (r.schedule.kind === 'weekly') return getLog(s, k, h.id) && isDone(s, h, k) ? 'done' : 'off';
  if (!isFixedScheduled(h, d)) return 'off';
  if (isDone(s, h, k)) return 'done';
  return k === todayKey() ? 'pending' : 'miss';
}

// ---------- Labels ----------
export function scheduleText(s: AppState, sc: Schedule) {
  if (sc.kind === 'weekly') return `${sc.times}× a week`;
  if (sc.kind === 'interval') return `Every ${sc.every} days`;
  const days = [...sc.days].sort().join();
  if (sc.days.length === 7) return 'Every day';
  if (days === '1,2,3,4,5') return 'Weekdays';
  if (days === '0,6') return 'Weekends';
  return weekOrder(s).filter(d => sc.days.includes(d)).map(d => DAY_SHORT[d]).join(' ');
}

export function targetText(h: { type: HabitType; unit?: string }, target: number) {
  switch (h.type) {
    case 'quantitative': return `${fmtNum(target)} ${h.unit || ''}`.trim();
    case 'timer': return `${fmtNum(target)} min`;
    case 'limit': return `Max ${fmtNum(target)} ${h.unit || ''}`.trim();
  }
  return '';
}

export function dayLabel(d: Date) {
  const t = today();
  if (sameDay(d, t)) return 'Today';
  if (sameDay(d, addDays(t, -1))) return 'Yesterday';
  if (sameDay(d, addDays(t, 1))) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

export { parseKey };
