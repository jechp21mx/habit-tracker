'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { today, todayKey, toKey, nowHM, sameDay, parseKey } from '@/lib/dates';
import { chime, haptic } from '@/lib/feedback';
import { dueOn, findHabit, getLog, isDone, isVacation, rule, setLog } from '@/lib/model';
import { clearSyncMeta, emptyOutbox, loadState, loadSyncMeta, mergeOutbox, outboxSize, saveState, saveSyncMeta } from '@/lib/storage';
import { getSupabase, syncConfigured } from '@/lib/supabase';
import { addToOutbox, everything, recordChanges, SyncEngine, type SyncStatus } from '@/lib/sync';
import { defaultState } from '@/lib/model';
import type { AppState, Habit, HabitTemplate, Tab } from '@/lib/types';
import { HabitDialog } from './HabitDialog';
import { TodayView } from './TodayView';
import { InsightsView } from './InsightsView';
import { HabitsView } from './HabitsView';
import { SettingsView } from './SettingsView';
import { GroupView } from './GroupView';
import { joinGroup } from '@/lib/social';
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
  account: {
    configured: boolean;
    user: { id: string; email: string } | null;
    status: SyncStatus;
    lastSyncedAt: number | null;
    pending: number;
    syncNow: () => void;
    signOut: () => Promise<void>;
  };
}

const AppCtx = createContext<AppCtxValue | null>(null);
export function useApp() {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('useApp must be used inside <HabitApp>');
  return ctx;
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'group', label: 'Group' },
  { id: 'insights', label: 'Insights' },
  { id: 'habits', label: 'Habits' },
  { id: 'settings', label: 'Settings' },
];
const PENDING_JOIN_KEY = 'habit-tracker-pending-join';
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
    // Invite links look like /#join/CODE. Remember the code so it survives the trip through sign-in.
    const m = window.location.hash.match(/^#join\/([\w-]+)/);
    if (m) {
      try { localStorage.setItem(PENDING_JOIN_KEY, m[1]); } catch {}
      window.history.replaceState(null, '', `${window.location.pathname}#group`);
    }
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

  // ---------- Cloud sync ----------
  const engineRef = useRef<SyncEngine | null>(null);
  const router = useRouter();
  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  // Without Supabase configured (e.g. local dev without .env.local) the app runs local-only
  const [authReady, setAuthReady] = useState(!syncConfigured);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(syncConfigured ? 'signed-out' : 'disabled');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pending, setPending] = useState(0);

  /** Every local change goes through here: save, record it for sync, schedule a push. */
  const commit = useCallback((prev: AppState, next: AppState) => {
    addToOutbox(recordChanges(prev, next));
    stateRef.current = next;
    saveState(next);
    setS(next);
    setPending(outboxSize(loadSyncMeta().outbox));
    engineRef.current?.schedule();
  }, []);

  const update = useCallback((fn: (draft: AppState) => void) => {
    if (!stateRef.current) return;
    const draft = structuredClone(stateRef.current);
    fn(draft);
    commit(stateRef.current, draft);
  }, [commit]);

  const replaceState = useCallback((next: AppState) => {
    if (!stateRef.current) return;
    commit(stateRef.current, structuredClone(next));
  }, [commit]);

  /** Changes that came from the cloud: save locally, but don't send them back. */
  const applyRemote = useCallback((next: AppState) => {
    stateRef.current = next;
    saveState(next);
    setS(next);
  }, []);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  // A failed email link lands here with ?error=…; explain it and tidy the address bar
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('error_code');
    if (!params.get('error') && !code) return;
    toast(code === 'otp_expired'
      ? 'That sign-in link was already used or expired. Request a new one in Settings.'
      : `Sign-in failed: ${params.get('error_description') || params.get('error')}`);
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }, [toast]);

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

  // Track the signed-in user
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    const toUser = (u: { id: string; email?: string } | null | undefined) => (u ? { id: u.id, email: u.email || '' } : null);
    // getSession reads the saved session from this device, so it works offline too
    sb.auth.getSession().then(({ data }) => {
      setUser(toUser(data.session?.user));
      setAuthReady(true);
    });
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      // Don't call Supabase from inside this callback (it can deadlock); just update state
      const next = toUser(session?.user);
      setUser(prev => (prev?.id === next?.id ? prev : next));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Start/stop the sync engine when the user signs in or out
  useEffect(() => {
    const sb = getSupabase();
    if (!sb || !user || !s) {
      engineRef.current?.stop();
      engineRef.current = null;
      if (syncConfigured) setSyncStatus('signed-out');
      return;
    }
    if (engineRef.current) return;

    const meta = loadSyncMeta();
    if (meta.userId !== user.id) {
      const cur = stateRef.current!;
      let next = cur;
      if (meta.userId) {
        // This device held another account's data: start fresh for this account
        next = defaultState();
      } else {
        // First sign-in on this device: upload what's here (the one-time import)
        next = structuredClone(cur);
        const now = Date.now();
        next.habits.forEach(h => { h.updatedAt ??= now; });
      }
      applyRemote(next);
      saveSyncMeta({ userId: user.id, lastPulled: null, lastSyncedAt: null, outbox: mergeOutbox(emptyOutbox(), everything(next)) });
    }

    const engine = new SyncEngine(sb, user.id, () => stateRef.current!, applyRemote, (status, at) => {
      setSyncStatus(status);
      setLastSyncedAt(at);
      setPending(outboxSize(loadSyncMeta().outbox));
    });
    engineRef.current = engine;
    void engine.sync();

    const syncNow = () => void engine.sync();
    const onVisible = () => { if (document.visibilityState === 'visible') syncNow(); };
    window.addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', onVisible);
    const iv = setInterval(syncNow, 60000);
    return () => {
      window.removeEventListener('online', syncNow);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(iv);
      engine.stop();
      if (engineRef.current === engine) engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, s === null, applyRemote]);

  // Finish joining a group from an invite link once signed in
  useEffect(() => {
    const sb = getSupabase();
    if (!sb || !user) return;
    let code: string | null = null;
    try { code = localStorage.getItem(PENDING_JOIN_KEY); } catch {}
    if (!code) return;
    try { localStorage.removeItem(PENDING_JOIN_KEY); } catch {}
    joinGroup(sb, code)
      .then(g => {
        try { localStorage.setItem('habit-tracker-group', g.id); } catch {}
        toast(`You joined ${g.name} 🎉`);
        window.location.hash = '#group';
        setTab('group');
      })
      .catch(e => toast(`Couldn't join the group: ${(e as Error).message}`));
  }, [user, toast]);

  // Signing in is required: send signed-out visitors to the sign-in page
  useEffect(() => {
    if (syncConfigured && authReady && !user) router.replace('/sign-in');
  }, [authReady, user, router]);

  const syncNow = useCallback(() => { void engineRef.current?.sync(); }, []);

  const signOut = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) return;
    const engine = engineRef.current;
    if (engine) {
      await engine.sync();
      const left = outboxSize(loadSyncMeta().outbox);
      if (left && !confirm(`${left} change${left === 1 ? " hasn't" : "s haven't"} reached the cloud yet (you may be offline). Sign out anyway and lose them?`)) return;
    }
    await sb.auth.signOut();
    clearSyncMeta();
    applyRemote(defaultState());
    setPending(0);
    setUser(null); // the gate above then shows the sign-in page
  }, [applyRemote]);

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
    account: { configured: syncConfigured, user, status: syncStatus, lastSyncedAt, pending, syncNow, signOut },
  } : null), [s, update, replaceState, selectedState, goDay, viewMonthState, openDialog, toast, timers, timerValue,
    startTimer, pauseTimer, cancelTimer, popId, celebrate, installEvent, standalone, ios, runInstall,
    user, syncStatus, lastSyncedAt, pending, syncNow, signOut]);

  if (!value || !authReady || (syncConfigured && !user)) return <div className="boot" aria-busy="true" />;

  return (
    <AppCtx.Provider value={value}>
      <header className="appbar">
        <div className="brand">
          Habits
          {user && (
            <a href="#settings" className={`sync-pill ${syncStatus}`} title="Cloud sync status">
              {{ syncing: 'Syncing…', synced: 'Synced', offline: 'Offline', error: 'Sync issue', 'signed-out': '', disabled: '' }[syncStatus]}
            </a>
          )}
        </div>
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
          {tab === 'group' && <GroupView />}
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
