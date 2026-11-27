'use strict';

// =====================================================================
// Constants
// =====================================================================
const STORAGE_KEY = 'habit-tracker-v2';
const LEGACY_KEY = 'habit-tracker-v1';
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const COLORS = ['#3d6bff', '#1f9d6b', '#e0533d', '#e09b2d', '#8a5cd1', '#1aa3b3', '#d1497f', '#6b6f76'];
const WINDOWS = [
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
  { id: 'anytime', label: 'Anytime' },
];
const TYPE_INFO = {
  boolean: { label: 'Check', hint: 'Done or not done. One tap.' },
  quantitative: { label: 'Amount', hint: 'Reach a daily target like 2000 ml or 20 pages. Partial progress is saved.' },
  timer: { label: 'Timer', hint: 'Run the built-in timer. It logs itself when time is up.' },
  limit: { label: 'Limit', hint: 'Stay at or under a cap, like max 2 coffees. Log each one as it happens.' },
};
const TEMPLATES = [
  { icon: '💧', title: 'Drink water', type: 'quantitative', target: 2000, unit: 'ml', step: 250, timeWindow: 'anytime', category: 'Health' },
  { icon: '🧘', title: 'Meditate', type: 'timer', target: 15, unit: 'min', timeWindow: 'morning', category: 'Mind' },
  { icon: '📖', title: 'Read', type: 'quantitative', target: 20, unit: 'pages', step: 5, timeWindow: 'evening', category: 'Mind' },
  { icon: '🏋️', title: 'Workout', type: 'boolean', schedule: { kind: 'weekly', times: 3 }, timeWindow: 'anytime', category: 'Health' },
  { icon: '☕', title: 'Coffee', type: 'limit', target: 2, unit: 'cups', step: 1, timeWindow: 'anytime', category: 'Health' },
  { icon: '🦷', title: 'Floss', type: 'boolean', timeWindow: 'evening', category: 'Health' },
];

// =====================================================================
// Small helpers
// =====================================================================
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const todayKey = () => toKey(today());
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const diffDays = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 864e5);
const sameDay = (a, b) => toKey(a) === toKey(b);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const fmtNum = n => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ''));
const pctText = r => (r == null ? '—' : `${Math.round(r * 100)}%`);
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const windowFor = t => (!t ? 'anytime' : t < '12:00' ? 'morning' : t < '17:00' ? 'afternoon' : 'evening');

function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function fmtClock(min) {
  const s = Math.max(0, Math.round(min * 60));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') {
      for (const [p, val] of Object.entries(v)) {
        if (val === '' || val == null) continue;
        if (p.startsWith('--')) node.style.setProperty(p, val); else node.style[p] = val;
      }
    } else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}
function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}
const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>';

// =====================================================================
// State & persistence
// Data model:
//   prefs:  { weekStart, haptics, sound, reminders, quietStart, quietEnd, vacation, vacationRanges }
//   habits: [{ id, title, description, type, unit, step, color, icon, category, timeWindow, time,
//              createdAt, archivedAt, order,
//              versions: [{ from, schedule, target }] }]   <- rule history, so past stats stay accurate
//   logs:   { 'YYYY-MM-DD': { habitId: { value, completed, skipped, note, updatedAt } } }
// =====================================================================
function defaultState() {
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

function normalizeHabit(h) {
  const created = h.createdAt || todayKey();
  return {
    id: h.id || uid(),
    title: h.title || 'Untitled',
    description: h.description || '',
    type: TYPE_INFO[h.type] ? h.type : 'boolean',
    unit: h.unit || '',
    step: Number(h.step) || 1,
    color: h.color || COLORS[0],
    icon: h.icon || '',
    category: h.category || '',
    timeWindow: h.timeWindow || windowFor(h.time),
    time: h.time || '',
    createdAt: created,
    archivedAt: h.archivedAt || null,
    order: h.order ?? 0,
    versions: h.versions?.length
      ? [...h.versions].sort((a, b) => a.from.localeCompare(b.from))
      : [{ from: created, schedule: { kind: 'days', days: [...ALL_DAYS] }, target: 1 }],
  };
}

// Convert data from the first version of the app (habits + completions).
function migrateV1(v1) {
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

function hydrate(s) {
  const d = defaultState();
  return {
    version: 2,
    prefs: { ...d.prefs, ...(s.prefs || {}) },
    habits: (s.habits || []).map(normalizeHabit),
    logs: s.logs || {},
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return hydrate(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return migrateV1(JSON.parse(legacy));
  } catch (e) { console.warn('Could not load saved data', e); }
  return defaultState();
}
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
}

let state = load();

// =====================================================================
// Domain logic
// =====================================================================
const startOfWeek = d => addDays(d, -((d.getDay() - state.prefs.weekStart + 7) % 7));
const weekOrder = () => ALL_DAYS.map(i => (i + state.prefs.weekStart) % 7);
const byOrder = (a, b) => a.order - b.order;
const activeHabits = () => state.habits.filter(h => !h.archivedAt).sort(byOrder);
const findHabit = id => state.habits.find(h => h.id === id);

// The rule (schedule + target) in effect on a given day, or null before the habit started.
function rule(h, key) {
  let r = null;
  for (const v of h.versions) { if (v.from <= key) r = v; else break; }
  return r;
}
const currentRule = h => rule(h, todayKey()) || h.versions[h.versions.length - 1];

function getLog(key, id) { return state.logs[key]?.[id]; }
function setLog(key, id, patch) {
  const day = state.logs[key] || (state.logs[key] = {});
  const l = { value: 0, completed: false, skipped: false, note: '', ...day[id], ...patch, updatedAt: Date.now() };
  if (!l.value && !l.completed && !l.skipped && !l.note) delete day[id]; else day[id] = l;
  if (!Object.keys(day).length) delete state.logs[key];
  save();
}

function isDone(h, key) {
  const r = rule(h, key);
  if (!r) return false;
  const l = getLog(key, h.id);
  const v = l?.value || 0;
  switch (h.type) {
    case 'boolean': return !!l?.completed;
    case 'quantitative': return v >= r.target;
    case 'timer': return v >= r.target || !!l?.completed;
    case 'limit': return v <= r.target;
  }
  return false;
}
const isOver = (h, key) => h.type === 'limit' && (getLog(key, h.id)?.value || 0) > (rule(h, key)?.target ?? Infinity);

function isVacation(key) {
  const p = state.prefs;
  if (p.vacation && key >= p.vacation.from) return true;
  return p.vacationRanges.some(r => key >= r.from && key <= r.to);
}

function weekCount(h, date) {
  const s = startOfWeek(date);
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const k = toKey(addDays(s, i));
    if (getLog(k, h.id) && isDone(h, k)) n++;
  }
  return n;
}

// Fixed schedules (days of week / every N days). Weekly quotas are handled separately.
function isFixedScheduled(h, date) {
  const key = toKey(date);
  const r = rule(h, key);
  if (!r || (h.archivedAt && h.archivedAt <= key)) return false;
  const s = r.schedule;
  if (s.kind === 'days') return s.days.includes(date.getDay());
  if (s.kind === 'interval') {
    const n = diffDays(s.anchor || r.from, key);
    return n >= 0 && n % s.every === 0;
  }
  return false;
}

// Should this habit show up on this day?
function dueOn(h, date) {
  const key = toKey(date);
  const r = rule(h, key);
  if (!r || (h.archivedAt && h.archivedAt <= key)) return false;
  if (r.schedule.kind !== 'weekly') return isFixedScheduled(h, date);
  if (getLog(key, h.id) && isDone(h, key)) return true;
  if (date < today()) return false;            // missed quota days never count against you
  return weekCount(h, date) < r.schedule.times;
}

function dayStats(date) {
  const key = toKey(date);
  if (isVacation(key)) return { due: 0, done: 0, vac: true };
  let due = 0, done = 0;
  for (const h of state.habits) {
    if (!dueOn(h, date) || getLog(key, h.id)?.skipped) continue;
    due++;
    if (isDone(h, key)) done++;
  }
  return { due, done, vac: false };
}

// Rolling consistency: share of opportunities completed in the last `days` days.
// Skips, vacation days and "today, not done yet" don't count against you.
function habitRate(h, days, end = today()) {
  const endKey = toKey(end);
  const tKey = todayKey();
  const r = rule(h, endKey);
  if (!r) return null;
  let ok = 0, opp = 0;
  if (r.schedule.kind === 'weekly') {
    const weeks = Math.max(1, Math.round(days / 7));
    let ws = startOfWeek(end);
    for (let w = 0; w < weeks; w++, ws = addDays(ws, -7)) {
      const weKey = toKey(addDays(ws, 6));
      if (weKey < h.createdAt) break;
      const times = (rule(h, weKey) || r).schedule.times || r.schedule.times;
      const done = weekCount(h, ws);
      const expected = weKey >= tKey ? Math.min(times, done) : times;
      opp += expected;
      ok += Math.min(done, expected);
    }
  } else {
    for (let i = 0; i < days; i++) {
      const d = addDays(end, -i);
      const k = toKey(d);
      if (k > tKey || !isFixedScheduled(h, d) || isVacation(k) || getLog(k, h.id)?.skipped) continue;
      const done = isDone(h, k);
      if (k === tKey && !done) continue;
      opp++;
      if (done) ok++;
    }
  }
  return opp ? { ok, opp, rate: ok / opp } : null;
}

function overallRate(days, end = today()) {
  let ok = 0, opp = 0;
  for (const h of state.habits) {
    const r = habitRate(h, days, end);
    if (r) { ok += r.ok; opp += r.opp; }
  }
  return opp ? ok / opp : null;
}

function bestWeekday() {
  const agg = ALL_DAYS.map(() => ({ done: 0, due: 0 }));
  for (let i = 1; i <= 56; i++) {
    const d = addDays(today(), -i);
    const s = dayStats(d);
    agg[d.getDay()].done += s.done;
    agg[d.getDay()].due += s.due;
  }
  let best = null;
  agg.forEach((a, day) => {
    if (a.due < 3) return;
    const rate = a.done / a.due;
    if (!best || rate > best.rate) best = { day, rate };
  });
  return best;
}

function dayStatus(h, d) {
  const k = toKey(d);
  if (d > today() || !rule(h, k)) return 'off';
  if (isVacation(k)) return 'vac';
  if (getLog(k, h.id)?.skipped) return 'skip';
  const r = rule(h, k);
  if (r.schedule.kind === 'weekly') return getLog(k, h.id) && isDone(h, k) ? 'done' : 'off';
  if (!isFixedScheduled(h, d)) return 'off';
  if (isDone(h, k)) return 'done';
  return k === todayKey() ? 'pending' : 'miss';
}

function scheduleText(s) {
  if (s.kind === 'weekly') return `${s.times}× a week`;
  if (s.kind === 'interval') return `Every ${s.every} days`;
  const days = [...s.days].sort().join();
  if (s.days.length === 7) return 'Every day';
  if (days === '1,2,3,4,5') return 'Weekdays';
  if (days === '0,6') return 'Weekends';
  return weekOrder().filter(d => s.days.includes(d)).map(d => DAY_SHORT[d]).join(' ');
}
function targetText(h, r) {
  switch (h.type) {
    case 'quantitative': return `${fmtNum(r.target)} ${h.unit}`.trim();
    case 'timer': return `${fmtNum(r.target)} min`;
    case 'limit': return `Max ${fmtNum(r.target)} ${h.unit}`.trim();
  }
  return '';
}
function dayLabel(d) {
  const t = today();
  if (sameDay(d, t)) return 'Today';
  if (sameDay(d, addDays(t, -1))) return 'Yesterday';
  if (sameDay(d, addDays(t, 1))) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

// =====================================================================
// Actions
// =====================================================================
let popId = null;           // habit that just got completed (for the check animation)
let audioCtx = null;

function chime() {
  try {
    audioCtx ??= new AudioContext();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(1320, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + 0.3);
  } catch {}
}
function haptic(pattern) {
  if (state.prefs.haptics && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern);
}
function celebrate(id) {
  popId = id;
  haptic(12);
  if (state.prefs.sound) chime();
}

function toggleDone(h, key) {
  const r = rule(h, key);
  const done = isDone(h, key);
  if (h.type === 'boolean') setLog(key, h.id, { completed: !done, value: done ? 0 : 1 });
  else if (h.type === 'quantitative') setLog(key, h.id, { value: done ? 0 : r.target });
  else if (h.type === 'timer') {
    if (timers[h.id]) delete timers[h.id];
    setLog(key, h.id, { value: done ? 0 : r.target, completed: !done });
  }
  if (!done) celebrate(h.id);
  render();
}

function bump(h, key, dir) {
  const wasDone = isDone(h, key);
  const cur = getLog(key, h.id)?.value || 0;
  const value = Math.max(0, Math.round((cur + dir * h.step) * 100) / 100);
  setLog(key, h.id, { value });
  if (h.type === 'quantitative' && !wasDone && isDone(h, key)) celebrate(h.id);
  if (h.type === 'limit' && dir > 0 && isOver(h, key)) haptic([20, 40, 20]);
  render();
}

function toggleSkip(h, key) {
  const l = getLog(key, h.id);
  setLog(key, h.id, { skipped: !l?.skipped });
  render();
}

function editNote(h, key) {
  const l = getLog(key, h.id);
  const note = prompt(`Note for "${h.title}"`, l?.note || '');
  if (note === null) return;
  setLog(key, h.id, { note: note.trim() });
  render();
}

// ----- Timers (kept in memory; progress is saved on pause/finish) -----
const timers = {};
const timerValue = id => timers[id].base + (Date.now() - timers[id].startedAt) / 60000;
function pauseTimerById(id) {
  const t = timers[id];
  if (!t) return;
  setLog(t.key, id, { value: Math.round(timerValue(id) * 100) / 100 });
  delete timers[id];
}
function startTimer(h, key) {
  Object.keys(timers).forEach(pauseTimerById);
  timers[h.id] = { key, startedAt: Date.now(), base: getLog(key, h.id)?.value || 0 };
  render();
}
function pauseTimer(h) { pauseTimerById(h.id); render(); }

// ----- Habit management -----
function moveHabit(h, dir) {
  const list = activeHabits();
  const i = list.indexOf(h);
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, n) => { x.order = n; });
  save();
  render();
}
function archiveHabit(h) {
  h.archivedAt = todayKey();
  delete timers[h.id];
  save();
  toast(`Archived "${h.title}"`);
  render();
}
function restoreHabit(h) {
  h.archivedAt = null;
  h.order = Math.max(-1, ...activeHabits().map(x => x.order)) + 1;
  save();
  render();
}
function deleteHabit(h) {
  if (!confirm(`Delete "${h.title}" and all of its history? This can't be undone.`)) return;
  state.habits = state.habits.filter(x => x.id !== h.id);
  for (const key of Object.keys(state.logs)) {
    delete state.logs[key][h.id];
    if (!Object.keys(state.logs[key]).length) delete state.logs[key];
  }
  delete timers[h.id];
  save();
  render();
}

// ----- Settings -----
function setVacation(on) {
  const p = state.prefs;
  if (on && !p.vacation) p.vacation = { from: todayKey() };
  if (!on && p.vacation) {
    p.vacationRanges.push({ from: p.vacation.from, to: todayKey() });
    p.vacation = null;
  }
  save();
  render();
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportJSON() {
  download(`habits-${todayKey()}.json`, JSON.stringify(state, null, 2), 'application/json');
}
function exportCSV() {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['date', 'habit', 'type', 'value', 'unit', 'completed', 'skipped', 'note']];
  for (const key of Object.keys(state.logs).sort()) {
    for (const [id, l] of Object.entries(state.logs[key])) {
      const h = findHabit(id);
      if (!h) continue;
      rows.push([key, h.title, h.type, l.value, h.unit, isDone(h, key), l.skipped, l.note]);
    }
  }
  download(`habits-${todayKey()}.csv`, rows.map(r => r.map(esc).join(',')).join('\n'), 'text/csv');
}
function importJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.habits) || typeof data.logs !== 'object') throw new Error('Not a habits export');
      if (!confirm(`Replace your current data with ${data.habits.length} habits from "${file.name}"?`)) return;
      state = hydrate(data);
      save();
      toast('Data imported');
      render();
    } catch (e) {
      alert(`Couldn't import that file: ${e.message}`);
    }
  };
  reader.readAsText(file);
}

// ----- Toast -----
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// =====================================================================
// Rendering
// =====================================================================
let selected = today();
let viewMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);

const TABS = ['today', 'insights', 'habits', 'settings'];
function currentTab() {
  const t = location.hash.slice(1);
  return TABS.includes(t) ? t : 'today';
}
function goDay(d) {
  selected = d;
  if (currentTab() === 'today') render(); else location.hash = '#today';
}

function render() {
  const tab = currentTab();
  document.querySelectorAll('[data-tab]').forEach(a => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== `view-${tab}`; });
  ({ today: renderToday, insights: renderInsights, habits: renderHabits, settings: renderSettings })[tab]();
  popId = null;
}

function ring(ratio, size = 76, label = null) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const wrap = el('div', { class: 'ring', style: { width: `${size}px`, height: `${size}px` } });
  wrap.append(svg(`
    <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}"/>
      <circle class="ring-fill" cx="${size / 2}" cy="${size / 2}" r="${r}"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - ratio)}"/>
    </svg>`));
  wrap.append(el('span', { class: 'ring-label' }, label ?? `${Math.round(ratio * 100)}%`));
  return wrap;
}

function emptyState(title, text) {
  return el('div', { class: 'empty-state' },
    el('h3', {}, title),
    el('p', {}, text),
    el('div', { class: 'template-grid' }, TEMPLATES.map(t =>
      el('button', { class: 'template', onclick: () => openDialog(null, t) },
        el('span', { class: 'template-icon' }, t.icon),
        el('span', {}, t.title),
        el('small', {}, t.type === 'boolean' ? TYPE_INFO.boolean.label : targetText(t, t))))),
    el('button', { class: 'btn primary', onclick: () => openDialog() }, 'Create your own'));
}

// ---------- Today ----------
function renderToday() {
  const v = $('view-today');
  const key = toKey(selected);
  const t = today();
  const stats = dayStats(selected);
  const ratio = stats.due ? stats.done / stats.due : 0;

  const head = el('div', { class: 'today-head' },
    el('div', {},
      el('h1', {}, dayLabel(selected)),
      el('p', { class: 'muted' }, selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))),
    stats.due ? ring(ratio, 76, `${stats.done}/${stats.due}`) : null);

  const ws = startOfWeek(selected);
  const strip = el('div', { class: 'week-strip' },
    el('button', { class: 'icon-btn', 'aria-label': 'Previous week', onclick: () => { selected = addDays(selected, -7); render(); } }, '‹'),
    Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i);
      const s = dayStats(d);
      const cls = ['day', sameDay(d, selected) && 'selected', sameDay(d, t) && 'is-today', d > t && 'future'].filter(Boolean).join(' ');
      return el('button', { class: cls, onclick: () => { selected = d; render(); }, 'aria-label': d.toDateString() },
        el('span', { class: 'dow' }, DAY_SHORT[d.getDay()].slice(0, 2)),
        el('span', { class: 'num' }, String(d.getDate())),
        el('span', { class: 'bar', style: { '--p': s.due && d <= t ? s.done / s.due : 0 } }));
    }),
    el('button', { class: 'icon-btn', 'aria-label': 'Next week', onclick: () => { selected = addDays(selected, 7); render(); } }, '›'));

  const parts = [head, strip];
  if (!sameDay(selected, t)) {
    parts.push(el('button', { class: 'link back-today', onclick: () => goDay(today()) }, '← Back to today'));
  }
  if (isVacation(key)) {
    parts.push(el('div', { class: 'banner' }, '🌴 Vacation mode. Nothing on this day counts against your consistency.'));
  }

  if (!state.habits.length) {
    parts.push(emptyState('Start with one small habit', 'Pick a template or make your own. You can change everything later.'));
    v.replaceChildren(...parts);
    return;
  }

  const due = state.habits.filter(h => dueOn(h, selected))
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || byOrder(a, b));

  if (!due.length) {
    parts.push(el('p', { class: 'empty' }, 'Nothing scheduled for this day. Enjoy the break.'));
  }
  for (const w of WINDOWS) {
    const items = due.filter(h => h.timeWindow === w.id);
    if (!items.length) continue;
    const doneN = items.filter(h => isDone(h, key) && !getLog(key, h.id)?.skipped).length;
    parts.push(el('section', { class: 'group' },
      el('div', { class: 'group-head' }, el('h2', {}, w.label), el('span', {}, `${doneN} of ${items.length}`)),
      el('ul', { class: 'rows' }, items.map(h => habitRow(h, selected)))));
  }
  v.replaceChildren(...parts);
}

function habitRow(h, date) {
  const key = toKey(date);
  const r = rule(h, key);
  const l = getLog(key, h.id) || {};
  const done = isDone(h, key);
  const future = date > today();
  const skipped = !!l.skipped;
  const locked = future || skipped;
  const running = timers[h.id]?.key === key;
  const value = running ? timerValue(h.id) : (l.value || 0);
  const over = isOver(h, key);

  // Left: the one-tap control
  let check;
  if (h.type === 'limit') {
    check = el('div', { class: `check static ${over ? 'over' : 'ok'}`, title: over ? 'Over the limit' : 'Within the limit' },
      over ? '!' : '≤');
  } else {
    check = el('button', {
      class: `check${done ? ' on' : ''}${popId === h.id ? ' pop' : ''}`,
      'aria-pressed': String(done), disabled: locked,
      'aria-label': `${done ? 'Undo' : 'Complete'} ${h.title}`,
      title: future ? "Future days can't be completed yet" : '',
      onclick: () => toggleDone(h, key),
    }, svg(CHECK_SVG));
  }

  // Middle: title, meta line, progress
  const meta = [];
  if (h.time) meta.push(fmtTime(h.time));
  if (h.type === 'quantitative') meta.push(`${fmtNum(value)} / ${fmtNum(r.target)} ${h.unit}`.trim());
  if (h.type === 'timer') meta.push(`${fmtNum(Math.floor(value))} / ${fmtNum(r.target)} min`);
  if (h.type === 'limit') meta.push(`${fmtNum(value)} of max ${fmtNum(r.target)} ${h.unit}`.trim());
  if (r.schedule.kind === 'weekly') meta.push(`${weekCount(h, date)}/${r.schedule.times} this week`);
  if (h.description) meta.push(h.description);

  const showBar = h.type === 'quantitative' || h.type === 'timer' || h.type === 'limit';
  const barRatio = clamp(value / (r.target || 1), 0, 1);

  const body = el('div', { class: 'row-body' },
    el('div', { class: 'row-title' },
      h.icon ? el('span', { class: 'row-icon' }, h.icon) : null,
      el('span', { class: 'name' }, h.title),
      skipped ? el('span', { class: 'tag' }, 'Skipped') : null),
    meta.length ? el('div', { class: 'row-meta' }, meta.join(' · ')) : null,
    l.note ? el('div', { class: 'row-note' }, `“${l.note}”`) : null,
    showBar && !skipped
      ? el('div', { class: `row-bar${over ? ' over' : ''}` }, el('span', { style: { width: `${barRatio * 100}%` } }))
      : null);

  // Right: type-specific controls + overflow menu
  const controls = el('div', { class: 'row-controls' });
  if (!skipped) {
    if (h.type === 'quantitative' || h.type === 'limit') {
      controls.append(el('div', { class: 'stepper' },
        el('button', { 'aria-label': `Decrease ${h.title}`, disabled: future || value <= 0, onclick: () => bump(h, key, -1) }, '−'),
        el('button', { class: 'plus', 'aria-label': `Add ${fmtNum(h.step)} ${h.unit}`, disabled: future, onclick: () => bump(h, key, 1) },
          `+${fmtNum(h.step)}`)));
    }
    if (h.type === 'timer' && !done) {
      controls.append(el('button', {
        class: `timer-btn${running ? ' running' : ''}`, disabled: future,
        onclick: () => (running ? pauseTimer(h) : startTimer(h, key)),
      },
        svg(running
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>'),
        el('span', { 'data-timer': h.id }, fmtClock(r.target - value))));
    }
  }
  if (!future) {
    const menu = el('details', { class: 'menu' },
      el('summary', { 'aria-label': `More options for ${h.title}` }, '⋯'),
      el('div', { class: 'menu-pop' },
        el('button', { onclick: () => toggleSkip(h, key) }, skipped ? 'Undo skip' : 'Skip this day'),
        el('button', { onclick: () => editNote(h, key) }, l.note ? 'Edit note' : 'Add note'),
        el('button', { onclick: () => openDialog(h) }, 'Edit habit')));
    controls.append(menu);
  }

  return el('li', {
    class: `habit-row${done && !skipped ? ' done' : ''}${skipped ? ' skipped' : ''}${over ? ' over' : ''}`,
    style: { '--c': h.color },
  }, check, body, controls);
}

// ---------- Insights ----------
function renderInsights() {
  const v = $('view-insights');
  const head = el('div', { class: 'page-head' }, el('h1', {}, 'Insights'),
    el('p', { class: 'muted' }, 'Consistency over time, not perfection. Skips and vacation days never count against you.'));
  if (!state.habits.length) {
    v.replaceChildren(head, el('p', { class: 'empty' }, 'Add a habit to start seeing patterns here.'));
    return;
  }

  const r7 = overallRate(7);
  const r30 = overallRate(30);
  const prev30 = overallRate(30, addDays(today(), -30));
  const ts = dayStats(today());
  const best = bestWeekday();
  let trend = 'Last 30 days';
  if (r30 != null && prev30 != null) {
    const d = Math.round((r30 - prev30) * 100);
    trend = d === 0 ? 'Same as the 30 days before' : `${d > 0 ? '↑' : '↓'} ${Math.abs(d)} pts vs. the 30 days before`;
  }

  const tiles = el('div', { class: 'tiles' },
    tile('7-day consistency', pctText(r7), 'Last 7 days', r7),
    tile('30-day consistency', pctText(r30), trend, r30),
    tile('Today', `${ts.done}/${ts.due}`, 'habits done', ts.due ? ts.done / ts.due : null),
    tile('Best day', best ? DAY_SHORT[best.day] : '—', best ? `${pctText(best.rate)} done on average` : 'Not enough data yet'));

  // Heatmap
  const weeks = 20;
  const start = addDays(startOfWeek(today()), -(weeks - 1) * 7);
  const heat = el('div', { class: 'heatmap', role: 'grid', 'aria-label': `Daily completion, last ${weeks} weeks` });
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i);
    if (d > today()) { heat.append(el('span', { class: 'cell blank' })); continue; }
    heat.append(dayCell(d, 'cell', null));
  }
  const heatLabels = el('div', { class: 'heat-days' }, weekOrder().map((d, i) => el('span', {}, i % 2 === 0 ? DAY_SHORT[d][0] : '')));

  // Calendar
  const cal = el('div', { class: 'calendar' });
  const leading = (viewMonth.getDay() - state.prefs.weekStart + 7) % 7;
  for (let i = 0; i < leading; i++) cal.append(el('span', { class: 'cal-day pad' }));
  const dim = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  for (let n = 1; n <= dim; n++) {
    const d = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), n);
    cal.append(dayCell(d, 'cal-day', String(n)));
  }

  const calendarCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('button', { class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => { viewMonth.setMonth(viewMonth.getMonth() - 1); render(); } }, '‹'),
      el('h2', {}, viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
      el('button', { class: 'icon-btn', 'aria-label': 'Next month', onclick: () => { viewMonth.setMonth(viewMonth.getMonth() + 1); render(); } }, '›')),
    el('div', { class: 'cal-weekdays' }, weekOrder().map(d => el('span', {}, DAY_SHORT[d].slice(0, 2)))),
    cal,
    legend());

  // Per habit
  const habitRows = activeHabits().map(h => {
    const a = habitRate(h, 7), b = habitRate(h, 30), p = habitRate(h, 30, addDays(today(), -30));
    let arrow = '';
    if (b && p) arrow = b.rate > p.rate + 0.05 ? '↑' : b.rate < p.rate - 0.05 ? '↓' : '→';
    const dots = el('div', { class: 'dots' }, Array.from({ length: 14 }, (_, i) => {
      const d = addDays(today(), i - 13);
      return el('span', { class: `dot-${dayStatus(h, d)}`, title: d.toDateString() });
    }));
    return el('li', { style: { '--c': h.color } },
      el('div', { class: 'ih-name' },
        el('span', { class: 'chip-icon' }, h.icon || h.title[0].toUpperCase()),
        el('div', {}, el('div', { class: 'name' }, h.title), el('div', { class: 'row-meta' }, scheduleText(currentRule(h).schedule)))),
      dots,
      el('div', { class: 'ih-stat' }, el('strong', {}, pctText(a?.rate)), el('small', {}, '7 days')),
      el('div', { class: 'ih-stat' }, el('strong', {}, pctText(b?.rate), arrow ? el('span', { class: 'arrow' }, ` ${arrow}`) : null), el('small', {}, '30 days')));
  });

  v.replaceChildren(head, tiles,
    el('div', { class: 'insight-grid' },
      el('section', { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', {}, `Last ${weeks} weeks`)),
        el('div', { class: 'heat-wrap' }, heatLabels, heat),
        legend()),
      calendarCard),
    el('section', { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', {}, 'By habit'), el('span', { class: 'muted small' }, 'Last 14 days')),
      el('ul', { class: 'insight-habits' }, habitRows)));
}

function tile(label, value, sub, ratio) {
  return el('div', { class: 'tile' },
    el('span', { class: 'tile-label' }, label),
    el('strong', { class: 'tile-value' }, value),
    el('span', { class: 'tile-sub' }, sub),
    ratio != null ? el('span', { class: 'tile-bar' }, el('span', { style: { width: `${ratio * 100}%` } })) : null);
}

function dayCell(d, cls, text) {
  const s = dayStats(d);
  const future = d > today();
  let lvl = 'none';
  if (s.vac) lvl = 'vac';
  else if (!future && s.due) lvl = `l${Math.round((s.done / s.due) * 4)}`;
  const classes = [cls, lvl, future && 'future', sameDay(d, today()) && 'is-today', sameDay(d, selected) && 'selected'].filter(Boolean).join(' ');
  const desc = s.vac ? 'vacation' : s.due ? `${s.done} of ${s.due} done` : 'nothing scheduled';
  return el('button', { class: classes, title: `${d.toDateString()}: ${desc}`, 'aria-label': `${d.toDateString()}: ${desc}`, onclick: () => goDay(d) },
    text);
}

function legend() {
  return el('div', { class: 'legend' }, 'Less',
    ['l0', 'l1', 'l2', 'l3', 'l4'].map(l => el('i', { class: l })), 'More',
    el('i', { class: 'vac' }), 'Vacation');
}

// ---------- Habits ----------
function renderHabits() {
  const v = $('view-habits');
  const active = activeHabits();
  const archived = state.habits.filter(h => h.archivedAt).sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));

  const head = el('div', { class: 'page-head row-between' },
    el('div', {}, el('h1', {}, 'Habits'), el('p', { class: 'muted' }, `${active.length} active`)),
    el('button', { class: 'btn primary', onclick: () => openDialog() }, 'New habit'));

  if (!state.habits.length) {
    v.replaceChildren(head, emptyState('No habits yet', 'Templates are a quick way to start.'));
    return;
  }

  const row = (h, i, isArchived) => {
    const r = currentRule(h);
    const meta = [TYPE_INFO[h.type].label, targetText(h, r), scheduleText(r.schedule),
      h.time ? fmtTime(h.time) : WINDOWS.find(w => w.id === h.timeWindow).label].filter(Boolean);
    return el('li', { class: 'lib-row', style: { '--c': h.color } },
      el('span', { class: 'chip-icon' }, h.icon || h.title[0].toUpperCase()),
      el('div', { class: 'row-body' },
        el('div', { class: 'row-title' }, el('span', { class: 'name' }, h.title),
          h.category ? el('span', { class: 'tag' }, h.category) : null),
        el('div', { class: 'row-meta' }, meta.join(' · ')),
        h.description ? el('div', { class: 'row-meta' }, h.description) : null),
      isArchived
        ? el('div', { class: 'lib-actions' },
            el('button', { class: 'btn small', onclick: () => restoreHabit(h) }, 'Restore'),
            el('button', { class: 'btn small danger', onclick: () => deleteHabit(h) }, 'Delete'))
        : el('div', { class: 'lib-actions' },
            el('button', { class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: () => moveHabit(h, -1) }, '↑'),
            el('button', { class: 'icon-btn', 'aria-label': 'Move down', disabled: i === active.length - 1, onclick: () => moveHabit(h, 1) }, '↓'),
            el('button', { class: 'btn small', onclick: () => openDialog(h) }, 'Edit'),
            el('button', { class: 'btn small', onclick: () => archiveHabit(h) }, 'Archive')));
  };

  const parts = [head];
  parts.push(active.length
    ? el('ul', { class: 'rows lib' }, active.map((h, i) => row(h, i, false)))
    : el('p', { class: 'empty' }, 'No active habits. Restore one below or create a new one.'));
  if (archived.length) {
    parts.push(el('details', { class: 'archived' },
      el('summary', {}, `Archived (${archived.length})`),
      el('p', { class: 'muted small' }, 'Archived habits keep their history but stop showing up on Today.'),
      el('ul', { class: 'rows lib' }, archived.map((h, i) => row(h, i, true)))));
  }
  v.replaceChildren(...parts);
}

// ---------- Settings ----------
function renderSettings() {
  const v = $('view-settings');
  const p = state.prefs;
  const sw = (checked, onchange, label) =>
    el('input', { type: 'checkbox', class: 'switch', checked, 'aria-label': label, onchange: e => onchange(e.target.checked) });
  const setting = (title, desc, control) =>
    el('div', { class: 'setting' }, el('div', {}, el('div', { class: 'name' }, title), desc ? el('p', { class: 'muted small' }, desc) : null), control);
  const group = (title, ...rows) => el('section', { class: 'card settings-group' }, el('h2', {}, title), ...rows);

  const notifSupported = 'Notification' in window;
  const vacSince = p.vacation ? ` On since ${parseKey(p.vacation.from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.` : '';

  v.replaceChildren(
    el('div', { class: 'page-head' }, el('h1', {}, 'Settings')),
    group('General',
      setting('Week starts on', null,
        el('select', { class: 'select', onchange: e => { p.weekStart = Number(e.target.value); save(); render(); } },
          el('option', { value: '1', selected: p.weekStart === 1 }, 'Monday'),
          el('option', { value: '0', selected: p.weekStart === 0 }, 'Sunday'))),
      setting('Vacation mode', `Pause everything while you travel, rest or recover. Those days won't count against you.${vacSince}`,
        sw(!!p.vacation, setVacation, 'Vacation mode'))),
    group('Reminders',
      setting('Reminders', notifSupported
        ? 'Get a notification at each habit\'s set time, as long as this page is open in a browser tab.'
        : "This browser doesn't support notifications.",
      sw(p.reminders, async on => {
        if (on && notifSupported && Notification.permission !== 'granted') {
          const res = await Notification.requestPermission();
          if (res !== 'granted') { toast('Notifications are blocked for this site'); render(); return; }
        }
        p.reminders = on; save(); render();
      }, 'Reminders')),
      setting('Quiet hours', 'No reminders between these times.',
        el('div', { class: 'time-range' },
          el('input', { type: 'time', value: p.quietStart, onchange: e => { p.quietStart = e.target.value; save(); } }),
          el('span', {}, 'to'),
          el('input', { type: 'time', value: p.quietEnd, onchange: e => { p.quietEnd = e.target.value; save(); } })))),
    group('App', installSetting(setting)),
    group('Feedback',
      setting('Haptics', 'A short vibration when you complete a habit (on phones that support it).',
        sw(p.haptics, on => { p.haptics = on; save(); }, 'Haptics')),
      setting('Sound', 'A soft chime when you complete a habit.',
        sw(p.sound, on => { p.sound = on; save(); if (on) chime(); }, 'Sound'))),
    group('Your data',
      setting('Export', 'Download a full backup (JSON) or a spreadsheet of every check-in (CSV).',
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn small', onclick: exportJSON }, 'JSON'),
          el('button', { class: 'btn small', onclick: exportCSV }, 'CSV'))),
      setting('Import', 'Restore from a JSON backup. This replaces what\'s here now.',
        el('button', { class: 'btn small', onclick: () => $('importFile').click() }, 'Choose file')),
      setting('Reset', 'Delete all habits and history from this browser.',
        el('button', {
          class: 'btn small danger', onclick: () => {
            if (!confirm('Delete all habits and history? Export a backup first if you might want it back.')) return;
            state = defaultState(); save(); render(); toast('All data deleted');
          },
        }, 'Delete all'))),
    el('p', { class: 'muted small footnote' }, 'Everything is stored only in this browser on this device.'));
}

// =====================================================================
// Add / edit dialog
// =====================================================================
let editingId = null;
let formDays = new Set(ALL_DAYS);
let formColor = COLORS[0];
const form = $('habitForm');
const F = form.elements;

function renderDayPicker() {
  $('dayPicker').replaceChildren(...weekOrder().map(d =>
    el('button', {
      type: 'button', 'aria-pressed': String(formDays.has(d)),
      onclick: () => { formDays.has(d) ? formDays.delete(d) : formDays.add(d); $('schedError').hidden = true; renderDayPicker(); },
    }, DAY_SHORT[d].slice(0, 2))));
}
function renderColorPicker() {
  $('colorPicker').replaceChildren(...COLORS.map(c =>
    el('button', {
      type: 'button', 'aria-label': `Color ${c}`, 'aria-pressed': String(c === formColor), style: { background: c },
      onclick: () => { formColor = c; renderColorPicker(); },
    })));
}

function syncForm() {
  const type = F.type.value;
  $('typeHint').textContent = TYPE_INFO[type].hint;
  $('targetRow').hidden = type === 'boolean';
  $('targetLabel').textContent = { quantitative: 'Daily target', timer: 'Minutes', limit: 'At most' }[type] || '';
  $('unitField').hidden = type === 'timer';
  $('stepField').hidden = type === 'timer';
  $('targetError').hidden = true;
  // Weekly quotas don't make sense for limits
  const weeklyInput = F.skind[1];
  weeklyInput.disabled = type === 'limit';
  $('weeklyOption').classList.toggle('disabled', type === 'limit');
  if (type === 'limit' && F.skind.value === 'weekly') F.skind.value = 'days';
  document.querySelectorAll('[data-sched]').forEach(n => { n.hidden = n.dataset.sched !== F.skind.value; });
  renderDayPicker();
  renderColorPicker();
}

function fillForm(src) {
  const sched = src.schedule || { kind: 'days', days: [...ALL_DAYS] };
  F.icon.value = src.icon || '';
  F.title.value = src.title || '';
  F.description.value = src.description || '';
  F.type.value = src.type || 'boolean';
  F.target.value = src.target ?? '';
  F.unit.value = src.unit || '';
  F.step.value = src.step ?? 1;
  F.skind.value = sched.kind;
  formDays = new Set(sched.days || ALL_DAYS);
  F.times.value = sched.times || 3;
  F.every.value = sched.every || 2;
  F.timeWindow.value = src.timeWindow || 'anytime';
  F.time.value = src.time || '';
  F.category.value = src.category || '';
  formColor = src.color || COLORS[state.habits.length % COLORS.length];
  $('schedError').hidden = true;
  syncForm();
}

function openDialog(habit = null, template = null) {
  editingId = habit?.id || null;
  $('dialogTitle').textContent = habit ? 'Edit habit' : 'New habit';
  $('startField').hidden = !!habit;
  F.start.value = todayKey();
  $('categoryList').replaceChildren(...[...new Set(state.habits.map(h => h.category).filter(Boolean))].map(c => el('option', { value: c })));

  const tpl = $('templates');
  tpl.hidden = !!habit;
  if (!habit) {
    tpl.replaceChildren(el('span', { class: 'muted small' }, 'Quick start'),
      ...TEMPLATES.map(t => el('button', { type: 'button', class: 'chip', onclick: () => fillForm(t) }, `${t.icon} ${t.title}`)));
  }

  if (habit) {
    const r = currentRule(habit);
    fillForm({ ...habit, schedule: r.schedule, target: r.target });
  } else {
    fillForm(template || {});
  }
  document.querySelectorAll('details.menu[open]').forEach(d => d.removeAttribute('open'));
  $('habitDialog').showModal();
  if (!template) F.title.focus();
}

form.addEventListener('change', e => { if (e.target.name === 'type' || e.target.name === 'skind') syncForm(); });
form.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
  formDays = new Set({ all: ALL_DAYS, weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] }[btn.dataset.preset]);
  $('schedError').hidden = true;
  renderDayPicker();
}));
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $('habitDialog').close()));

form.addEventListener('submit', e => {
  e.preventDefault();
  const title = F.title.value.trim();
  if (!title) { F.title.focus(); return; }
  const type = F.type.value;
  const tKey = todayKey();
  const existing = editingId ? findHabit(editingId) : null;
  const cur = existing ? currentRule(existing) : null;

  const target = type === 'boolean' ? 1 : Number(F.target.value);
  if (type !== 'boolean' && !(target > 0)) { $('targetError').hidden = false; F.target.focus(); return; }

  let schedule;
  const kind = F.skind.value;
  if (kind === 'days') {
    if (!formDays.size) { $('schedError').hidden = false; return; }
    schedule = { kind, days: [...formDays].sort() };
  } else if (kind === 'weekly') {
    schedule = { kind, times: clamp(Math.round(Number(F.times.value) || 1), 1, 7) };
  } else {
    const every = clamp(Math.round(Number(F.every.value) || 2), 2, 365);
    const anchor = cur?.schedule.kind === 'interval' ? cur.schedule.anchor : (existing ? tKey : (F.start.value || tKey));
    schedule = { kind, every, anchor };
  }

  const time = F.time.value;
  let timeWindow = F.timeWindow.value;
  if (time && timeWindow === 'anytime') timeWindow = windowFor(time);

  const fields = {
    title, type, time, timeWindow, color: formColor,
    description: F.description.value.trim(),
    unit: type === 'timer' ? 'min' : F.unit.value.trim(),
    step: Number(F.step.value) > 0 ? Number(F.step.value) : 1,
    icon: F.icon.value.trim(),
    category: F.category.value.trim(),
  };

  if (existing) {
    Object.assign(existing, fields);
    // Schedule/target changes apply from today on, so past consistency stays accurate.
    if (JSON.stringify(cur.schedule) !== JSON.stringify(schedule) || cur.target !== target) {
      const from = tKey < existing.createdAt ? existing.createdAt : tKey;
      const last = existing.versions[existing.versions.length - 1];
      if (last.from === from) Object.assign(last, { schedule, target });
      else existing.versions.push({ from, schedule, target });
    }
  } else {
    const start = F.start.value || tKey;
    state.habits.push(normalizeHabit({
      ...fields, id: uid(), createdAt: start,
      order: Math.max(-1, ...state.habits.map(h => h.order)) + 1,
      versions: [{ from: start, schedule, target }],
    }));
  }
  save();
  $('habitDialog').close();
  toast(existing ? 'Habit updated' : 'Habit added');
  render();
});

// =====================================================================
// Global wiring
// =====================================================================
document.querySelectorAll('[data-new-habit]').forEach(b => b.addEventListener('click', () => openDialog()));
window.addEventListener('hashchange', render);
$('importFile').addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) importJSON(file);
  e.target.value = '';
});
// Close any open "⋯" menu when clicking elsewhere
document.addEventListener('click', e => {
  document.querySelectorAll('details.menu[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); });
});
// Keyboard: "n" opens a new habit
document.addEventListener('keydown', e => {
  if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !$('habitDialog').open && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
    e.preventDefault();
    openDialog();
  }
});

// Every second: advance timers, and re-render if the day rolled over.
let lastDay = todayKey();
setInterval(() => {
  for (const id of Object.keys(timers)) {
    const h = findHabit(id);
    const t = timers[id];
    const target = rule(h, t.key)?.target || 0;
    const val = timerValue(id);
    if (val >= target) {
      delete timers[id];
      setLog(t.key, id, { value: target, completed: true });
      celebrate(id);
      toast(`${h.title}: done`);
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification(`${h.title} complete`);
      render();
    } else {
      document.querySelectorAll(`[data-timer="${id}"]`).forEach(n => { n.textContent = fmtClock(target - val); });
    }
  }
  if (todayKey() !== lastDay) {
    if (sameDay(selected, parseKey(lastDay))) selected = today();
    lastDay = todayKey();
    render();
  }
}, 1000);

// Reminders: while the page is open, notify at each habit's set time (outside quiet hours).
const reminded = new Set();
function inQuietHours(hm) {
  const { quietStart: s, quietEnd: e } = state.prefs;
  if (!s || !e || s === e) return false;
  return s < e ? hm >= s && hm < e : hm >= s || hm < e;
}
setInterval(() => {
  if (!state.prefs.reminders || !('Notification' in window) || Notification.permission !== 'granted') return;
  const hm = nowHM();
  const key = todayKey();
  if (inQuietHours(hm) || isVacation(key)) return;
  for (const h of state.habits) {
    const tag = `${key}:${h.id}`;
    if (h.time !== hm || reminded.has(tag) || !dueOn(h, today()) || isDone(h, key) || getLog(key, h.id)?.skipped) continue;
    if (h.type === 'limit') continue;
    reminded.add(tag);
    const n = new Notification(`${h.icon ? h.icon + ' ' : ''}${h.title}`, { body: h.description || 'Time for this habit.', tag });
    n.onclick = () => { window.focus(); goDay(today()); n.close(); };
  }
}, 15000);

// =====================================================================
// Installable app (PWA)
// =====================================================================
let installPrompt = null;   // Chrome/Edge/Android hand us this so we can show our own Install button
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  if (currentTab() === 'settings') render();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  toast('Habits is installed');
  render();
});

function installSetting(setting) {
  const why = 'It opens full-screen from your home screen and works offline.';
  if (isStandalone()) return setting('Installed app', "You're using the installed version.", el('span', { class: 'tag' }, 'Installed'));
  if (installPrompt) {
    return setting('Install app', why, el('button', {
      class: 'btn small', onclick: async () => {
        installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
        render();
      },
    }, 'Install'));
  }
  if (isIOS()) return setting('Install app', `In Safari, tap the Share button, then "Add to Home Screen". ${why}`, null);
  return setting('Install app', `Use your browser's menu: "Install app" or "Add to Home Screen". ${why}`, null);
}

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(e => console.warn('Offline support unavailable', e));
  });
}

render();
