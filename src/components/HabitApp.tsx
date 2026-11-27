'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { today, todayKey, toKey, nowHM, sameDay, parseKey } from '@/lib/dates';
import { chime, haptic } from '@/lib/feedback';
import { dueOn, findHabit, getLog, isDone, isVacation, rule, setLog } from '@/lib/model';
import { loadState, saveState } from '@/lib/storage';
import type { AppState, Habit, HabitTemplate, Tab } from '@/lib/types';
import { HabitDialog } from './HabitDialog';
import { TodayView } from './TodayView';
import { InsightsView } from './InsightsView';
import { HabitsView } from './HabitsView';
import { SettingsView } from './SettingsView';
import { TabIcon, PlusIcon } from './icons';

// ---------- Context ----------
interface TimerState { key: string; startedAt: number; base: number }
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
interface DialogState { open: boolean; habit: Habit | null; template: HabitTemplate | null; nonce: number }

interface AppCtxValue {
  s: AppState;
  update: (fn: (draft: AppState) => void) => void;
  replaceState: (next: AppState) => void;
  selected: Date;
  setSelected: (d: Date) => void;
  goDay: (d: Date) => void;
  viewMonth: Date;
  setViewMonth: (d: Date) => void;
  openDialog: (habit?: Habit | null, template?: HabitTemplate | null) => void;
  toast: (msg: string) => void;
  timers: Record<string, TimerState>;
  timerValue: (id: string) => number;
  startTimer: (h: Habit, key: string) => void;
  pauseTimer: (id: string) => void;
  cancelTimer: (id: string) => void;
  popId: string | null;
  celebrate: (id: string) => void;
  install: { available: boolean; standalone: boolean; ios: boolean; run: () => Promise<void> };
}

const AppCtx = createContext<AppCtxValue | null>(null);
export function useApp() {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('useApp must be used inside <HabitApp>');
  return ctx;
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'insights', label: 'Insights' },
  { id: 'habits', label: 'Habits' },
  { id: 'settings', label: 'Settings' },
];
const tabFromHash = (): Tab => {
  const t = window.location.hash.slice(1);
  return TABS.some(x => x.id === t) ? (t as Tab) : 'today';
};

// ---------- App ----------
export default function HabitApp() {
  const [s, setS] = useState<AppState | null>(null);
  const stateRef = useRef<AppState | null>(null);

  const [tab, setTab] = useState<Tab>('today');
  // Dates are read on the visitor's device after load (never during prerender)
  const [selectedState, setSelected] = useState<Date | null>(null);
  const [viewMonthState, setViewMonth] = useState<Date | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ open: false, habit: null, template: null, nonce: 0 });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [timers, setTimers] = useState<Record<string, TimerState>>({});
  const timersRef = useRef(timers);
  timersRef.current = timers;
  const [, setTick] = useState(0);
  const [popId, setPopId] = useState<string | null>(null);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [ios, setIos] = useState(false);

  // Load saved data (browser only)
  useEffect(() => {
    const loaded = loadState();
    stateRef.current = loaded;
    const now = today();
    setSelected(now);
    setViewMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setS(loaded);
    setTab(tabFromHash());
    setStandalone(matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  }, []);

  const update = useCallback((fn: (draft: AppState) => void) => {
    if (!stateRef.current) return;
    const draft = structuredClone(stateRef.current);
    fn(draft);
    stateRef.current = draft;
    saveState(draft);
    setS(draft);
  }, []);

  const replaceState = useCallback((next: AppState) => {
    stateRef.current = next;
    saveState(next);
    setS(next);
  }, []);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const celebrate = useCallback((id: string) => {
    const prefs = stateRef.current?.prefs;
    setPopId(id);
    setTimeout(() => setPopId(p => (p === id ? null : p)), 450);
    haptic(!!prefs?.haptics, 12);
    if (prefs?.sound) chime();
  }, []);

  // ---------- Navigation ----------
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const goDay = useCallback((d: Date) => {
    setSelected(d);
    if (tabFromHash() !== 'today') window.location.hash = '#today';
  }, []);

  const openDialog = useCallback((habit: Habit | null = null, template: HabitTemplate | null = null) => {
    setDialog(d => ({ open: true, habit, template, nonce: d.nonce + 1 }));
  }, []);

  // ---------- Timers ----------
  const timerValue = useCallback((id: string) => {
    const t = timersRef.current[id];
    return t ? t.base + (Date.now() - t.startedAt) / 60000 : 0;
  }, []);

  const pauseTimer = useCallback((id: string) => {
    const t = timersRef.current[id];
    if (!t) return;
    const value = Math.round(timerValue(id) * 100) / 100;
    update(d => setLog(d, t.key, id, { value }));
    setTimers(({ [id]: _, ...rest }) => rest);
  }, [timerValue, update]);

  const cancelTimer = useCallback((id: string) => {
    setTimers(({ [id]: _, ...rest }) => rest);
  }, []);

  const startTimer = useCallback((h: Habit, key: string) => {
    Object.keys(timersRef.current).forEach(pauseTimer);
    const base = (stateRef.current && getLog(stateRef.current, key, h.id)?.value) || 0;
    setTimers(ts => ({ ...ts, [h.id]: { key, startedAt: Date.now(), base } }));
  }, [pauseTimer]);

  // Every second while a timer runs: re-render, and finish timers that reached their target
  useEffect(() => {
    if (!Object.keys(timers).length) return;
    const iv = setInterval(() => {
      const st = stateRef.current;
      if (!st) return;
      for (const [id, t] of Object.entries(timersRef.current)) {
        const h = findHabit(st, id);
        const target = h ? rule(h, t.key)?.target ?? 0 : 0;
        if (!h || timerValue(id) >= target) {
          setTimers(({ [id]: _, ...rest }) => rest);
          if (!h) continue;
          update(d => setLog(d, t.key, id, { value: target, completed: true }));
          celebrate(id);
          toast(`${h.title}: done`);
          if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
            new Notification(`${h.title} complete`);
          }
        }
      }
      setTick(n => n + 1);
    }, 1000);
    return () => clearInterval(iv);
  }, [timers, timerValue, update, celebrate, toast]);

  // ---------- Day rollover ----------
  useEffect(() => {
    let last = todayKey();
    const iv = setInterval(() => {
      const now = todayKey();
      if (now === last) return;
      setSelected(sel => (sel && toKey(sel) === last ? today() : sel));
      last = now;
      setTick(n => n + 1);
    }, 30000);
    return () => clearInterval(iv);
  }, []);

  // ---------- Reminders (while the page is open) ----------
  useEffect(() => {
    const reminded = new Set<string>();
    const inQuiet = (hm: string, start: string, end: string) =>
      !!start && !!end && start !== end && (start < end ? hm >= start && hm < end : hm >= start || hm < end);
    const iv = setInterval(() => {
      const st = stateRef.current;
      if (!st?.prefs.reminders || !('Notification' in window) || Notification.permission !== 'granted') return;
      const hm = nowHM();
      const key = todayKey();
      if (inQuiet(hm, st.prefs.quietStart, st.prefs.quietEnd) || isVacation(st, key)) return;
      for (const h of st.habits) {
        const tag = `${key}:${h.id}`;
        if (h.type === 'limit' || h.time !== hm || reminded.has(tag)) continue;
        if (!dueOn(st, h, today()) || isDone(st, h, key) || getLog(st, key, h.id)?.skipped) continue;
        reminded.add(tag);
        const n = new Notification(`${h.icon ? `${h.icon} ` : ''}${h.title}`, { body: h.description || 'Time for this habit.', tag });
        n.onclick = () => { window.focus(); goDay(today()); n.close(); };
      }
    }, 15000);
    return () => clearInterval(iv);
  }, [goDay]);

  // ---------- Installable app ----------
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallEvent(e as BeforeInstallPromptEvent); };
    const onInstalled = () => { setInstallEvent(null); setStandalone(true); toast('Habits is installed'); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [toast]);

  // Service worker for offline support (production only, so it never caches dev builds)
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').then(async () => {
      const reg = await navigator.serviceWorker.ready;
      // Hand the worker every file this page loaded, so the app opens offline right away
      const urls = [location.pathname, ...performance.getEntriesByType('resource').map(e => e.name)]
        .filter(u => new URL(u, location.href).origin === location.origin);
      reg.active?.postMessage({ type: 'cache-urls', urls });
    }).catch(e => console.warn('Offline support unavailable', e));
  }, []);

  // Close any open "⋯" menu when clicking elsewhere; "n" opens a new habit
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      document.querySelectorAll('details.menu[open]').forEach(d => {
        if (!d.contains(e.target as Node)) d.removeAttribute('open');
      });
    };
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('dialog[open]') && !['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) {
        e.preventDefault();
        openDialog();
      }
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [openDialog]);

  const runInstall = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  }, [installEvent]);

  const value = useMemo<AppCtxValue | null>(() => (s && selectedState && viewMonthState ? {
    s, update, replaceState, selected: selectedState, setSelected, goDay, viewMonth: viewMonthState, setViewMonth, openDialog, toast,
    timers, timerValue, startTimer, pauseTimer, cancelTimer, popId, celebrate,
    install: { available: !!installEvent, standalone, ios, run: runInstall },
  } : null), [s, update, replaceState, selectedState, goDay, viewMonthState, openDialog, toast, timers, timerValue,
    startTimer, pauseTimer, cancelTimer, popId, celebrate, installEvent, standalone, ios, runInstall]);

  if (!value) return <div className="boot" aria-busy="true" />;

  return (
    <AppCtx.Provider value={value}>
      <header className="appbar">
        <div className="brand">Habits</div>
        <nav className="tabs" aria-label="Main">
          {TABS.map(t => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}>
              <TabIcon tab={t.id} />
              <span>{t.label}</span>
            </a>
          ))}
        </nav>
        <button className="btn primary new-habit" onClick={() => openDialog()}>New habit</button>
      </header>

      <main>
        <section className="view" key={tab}>
          {tab === 'today' && <TodayView />}
          {tab === 'insights' && <InsightsView />}
          {tab === 'habits' && <HabitsView />}
          {tab === 'settings' && <SettingsView />}
        </section>
      </main>

      <button className="fab" aria-label="New habit" onClick={() => openDialog()}>
        <PlusIcon />
      </button>

      <HabitDialog
        key={dialog.nonce}
        open={dialog.open}
        habit={dialog.habit}
        template={dialog.template}
        onClose={() => setDialog(d => ({ ...d, open: false }))}
      />

      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}

// Re-exported so views can format the selected day the same way
export { sameDay, parseKey };
