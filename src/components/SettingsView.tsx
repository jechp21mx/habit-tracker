'use client';

import { useRef } from 'react';
import { parseKey, todayKey } from '@/lib/dates';
import { chime } from '@/lib/feedback';
import { defaultState, findHabit, hydrate, isDone } from '@/lib/model';
import type { AppState, Prefs } from '@/lib/types';
import { useApp } from './HabitApp';
import { Setting, Switch } from './ui';
import { AccountSection } from './AccountSection';

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SettingsView() {
  const { s, update, replaceState, toast, install, account } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const p = s.prefs;
  const setPref = <K extends keyof Prefs>(k: K, v: Prefs[K]) => update(d => { d.prefs[k] = v; });
  const notifSupported = typeof window !== 'undefined' && 'Notification' in window;

  const setVacation = (on: boolean) => update(d => {
    if (on && !d.prefs.vacation) d.prefs.vacation = { from: todayKey() };
    if (!on && d.prefs.vacation) {
      d.prefs.vacationRanges.push({ from: d.prefs.vacation.from, to: todayKey() });
      d.prefs.vacation = null;
    }
  });

  const setReminders = async (on: boolean) => {
    if (on && notifSupported && Notification.permission !== 'granted') {
      const res = await Notification.requestPermission();
      if (res !== 'granted') { toast('Notifications are blocked for this site'); return; }
    }
    setPref('reminders', on);
  };

  const exportJSON = () => download(`habits-${todayKey()}.json`, JSON.stringify(s, null, 2), 'application/json');
  const exportCSV = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows: unknown[][] = [['date', 'habit', 'type', 'value', 'unit', 'completed', 'skipped', 'note']];
    for (const key of Object.keys(s.logs).sort()) {
      for (const [id, l] of Object.entries(s.logs[key])) {
        const h = findHabit(s, id);
        if (h) rows.push([key, h.title, h.type, l.value, h.unit, isDone(s, h, key), l.skipped, l.note]);
      }
    }
    download(`habits-${todayKey()}.csv`, rows.map(r => r.map(esc).join(',')).join('\n'), 'text/csv');
  };
  const importJSON = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as Partial<AppState>;
        if (!Array.isArray(data.habits) || typeof data.logs !== 'object') throw new Error('Not a habits export');
        if (!confirm(`Replace your current data with ${data.habits.length} habits from "${file.name}"?`)) return;
        replaceState(hydrate(data));
        toast('Data imported');
      } catch (e) {
        alert(`Couldn't import that file: ${(e as Error).message}`);
      }
    };
    reader.readAsText(file);
  };

  const why = 'It opens full-screen from your home screen and works offline.';
  const vacSince = p.vacation
    ? ` On since ${parseKey(p.vacation.from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.`
    : '';

  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>

      <AccountSection />

      <section className="card settings-group">
        <h2>General</h2>
        <Setting title="Week starts on">
          <select className="select" value={p.weekStart} onChange={e => setPref('weekStart', Number(e.target.value))}>
            <option value={1}>Monday</option>
            <option value={0}>Sunday</option>
          </select>
        </Setting>
        <Setting title="Vacation mode" desc={`Pause everything while you travel, rest or recover. Those days won't count against you.${vacSince}`}>
          <Switch checked={!!p.vacation} onChange={setVacation} label="Vacation mode" />
        </Setting>
      </section>

      <section className="card settings-group">
        <h2>Reminders</h2>
        <Setting
          title="Reminders"
          desc={notifSupported
            ? "Get a notification at each habit's set time, as long as the app is open."
            : "This browser doesn't support notifications."}
        >
          <Switch checked={p.reminders} onChange={setReminders} label="Reminders" />
        </Setting>
        <Setting title="Quiet hours" desc="No reminders between these times.">
          <div className="time-range">
            <input type="time" value={p.quietStart} onChange={e => setPref('quietStart', e.target.value)} />
            <span>to</span>
            <input type="time" value={p.quietEnd} onChange={e => setPref('quietEnd', e.target.value)} />
          </div>
        </Setting>
      </section>

      <section className="card settings-group">
        <h2>App</h2>
        {install.standalone ? (
          <Setting title="Installed app" desc="You're using the installed version."><span className="tag">Installed</span></Setting>
        ) : install.available ? (
          <Setting title="Install app" desc={why}><button className="btn small" onClick={install.run}>Install</button></Setting>
        ) : install.ios ? (
          <Setting title="Install app" desc={`In Safari, tap the Share button, then "Add to Home Screen". ${why}`} />
        ) : (
          <Setting title="Install app" desc={`Use your browser's menu: "Install app" or "Add to Home Screen". ${why}`} />
        )}
      </section>

      <section className="card settings-group">
        <h2>Feedback</h2>
        <Setting title="Haptics" desc="A short vibration when you complete a habit (on phones that support it).">
          <Switch checked={p.haptics} onChange={v => setPref('haptics', v)} label="Haptics" />
        </Setting>
        <Setting title="Sound" desc="A soft chime when you complete a habit.">
          <Switch checked={p.sound} onChange={v => { setPref('sound', v); if (v) chime(); }} label="Sound" />
        </Setting>
      </section>

      <section className="card settings-group">
        <h2>Your data</h2>
        <Setting title="Export" desc="Download a full backup (JSON) or a spreadsheet of every check-in (CSV).">
          <div className="btn-row">
            <button className="btn small" onClick={exportJSON}>JSON</button>
            <button className="btn small" onClick={exportCSV}>CSV</button>
          </div>
        </Setting>
        <Setting title="Import" desc="Restore from a JSON backup. This replaces what's here now.">
          <button className="btn small" onClick={() => fileRef.current?.click()}>Choose file</button>
          <input
            ref={fileRef} type="file" accept="application/json,.json" hidden
            onChange={e => { const f = e.target.files?.[0]; if (f) importJSON(f); e.target.value = ''; }}
          />
        </Setting>
        <Setting title="Reset" desc={account.user ? 'Delete all habits and history from your account, on every device.' : 'Delete all habits and history from this browser.'}>
          <button
            className="btn small danger"
            onClick={() => {
              if (!confirm('Delete all habits and history? Export a backup first if you might want it back.')) return;
              replaceState(defaultState());
              toast('All data deleted');
            }}
          >
            Delete all
          </button>
        </Setting>
      </section>

      <p className="muted small footnote">
        {account.user
          ? 'Your habits are saved on this device and backed up to your account.'
          : 'Everything is stored only in this browser on this device.'}
      </p>
    </>
  );
}
