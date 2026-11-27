'use client';

import { addDays, clamp, fmtClock, fmtNum, fmtTime, sameDay, today, toKey } from '@/lib/dates';
import {
  byOrder, DAY_SHORT, dayLabel, dayStats, dueOn, getLog, isDone, isOver, isVacation,
  rule, setLog, startOfWeek, WINDOWS, weekCount,
} from '@/lib/model';
import { haptic } from '@/lib/feedback';
import type { Habit } from '@/lib/types';
import { useApp } from './HabitApp';
import { CheckIcon, PlayIcon } from './icons';
import { closeMenu, EmptyState, Ring } from './ui';

export function TodayView() {
  const { s, selected, setSelected, goDay, openDialog } = useApp();
  const key = toKey(selected);
  const t = today();
  const stats = dayStats(s, selected);
  const ws = startOfWeek(s, selected);

  const due = s.habits
    .filter(h => dueOn(s, h, selected))
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || byOrder(a, b));

  return (
    <>
      <div className="today-head">
        <div>
          <h1>{dayLabel(selected)}</h1>
          <p className="muted">{selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        </div>
        {stats.due > 0 && <Ring ratio={stats.done / stats.due} label={`${stats.done}/${stats.due}`} />}
      </div>

      <div className="week-strip">
        <button className="icon-btn" aria-label="Previous week" onClick={() => setSelected(addDays(selected, -7))}>‹</button>
        {Array.from({ length: 7 }, (_, i) => {
          const d = addDays(ws, i);
          const ds = dayStats(s, d);
          const cls = ['day', sameDay(d, selected) && 'selected', sameDay(d, t) && 'is-today', d > t && 'future'].filter(Boolean).join(' ');
          return (
            <button key={i} className={cls} onClick={() => setSelected(d)} aria-label={d.toDateString()}>
              <span className="dow">{DAY_SHORT[d.getDay()].slice(0, 2)}</span>
              <span className="num">{d.getDate()}</span>
              <span className="bar" style={{ '--p': ds.due && d <= t ? ds.done / ds.due : 0 } as React.CSSProperties} />
            </button>
          );
        })}
        <button className="icon-btn" aria-label="Next week" onClick={() => setSelected(addDays(selected, 7))}>›</button>
      </div>

      {!sameDay(selected, t) && <button className="link back-today" onClick={() => goDay(today())}>← Back to today</button>}
      {isVacation(s, key) && <div className="banner">🌴 Vacation mode. Nothing on this day counts against your consistency.</div>}

      {!s.habits.length ? (
        <EmptyState
          title="Start with one small habit"
          text="Pick a template or make your own. You can change everything later."
          onPick={tpl => openDialog(null, tpl)}
          onCustom={() => openDialog()}
        />
      ) : (
        <>
          {!due.length && <p className="empty">Nothing scheduled for this day. Enjoy the break.</p>}
          {WINDOWS.map(w => {
            const items = due.filter(h => h.timeWindow === w.id);
            if (!items.length) return null;
            const doneN = items.filter(h => isDone(s, h, key) && !getLog(s, key, h.id)?.skipped).length;
            return (
              <section className="group" key={w.id}>
                <div className="group-head"><h2>{w.label}</h2><span>{doneN} of {items.length}</span></div>
                <ul className="rows">{items.map(h => <HabitRow key={h.id} h={h} date={selected} />)}</ul>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

function HabitRow({ h, date }: { h: Habit; date: Date }) {
  const { s, update, celebrate, popId, timers, timerValue, startTimer, pauseTimer, cancelTimer, openDialog } = useApp();
  const key = toKey(date);
  const r = rule(h, key)!;
  const l = getLog(s, key, h.id);
  const done = isDone(s, h, key);
  const future = date > today();
  const skipped = !!l?.skipped;
  const running = timers[h.id]?.key === key;
  const value = running ? timerValue(h.id) : (l?.value || 0);
  const over = isOver(s, h, key);

  const toggleDone = () => {
    cancelTimer(h.id);
    update(d => {
      if (h.type === 'boolean') setLog(d, key, h.id, { completed: !done, value: done ? 0 : 1 });
      else if (h.type === 'quantitative') setLog(d, key, h.id, { value: done ? 0 : r.target });
      else if (h.type === 'timer') setLog(d, key, h.id, { value: done ? 0 : r.target, completed: !done });
    });
    if (!done) celebrate(h.id);
  };

  const bump = (dir: 1 | -1) => {
    const next = Math.max(0, Math.round(((l?.value || 0) + dir * h.step) * 100) / 100);
    update(d => setLog(d, key, h.id, { value: next }));
    if (h.type === 'quantitative' && !done && next >= r.target) celebrate(h.id);
    if (h.type === 'limit' && dir > 0 && next > r.target) haptic(s.prefs.haptics, [20, 40, 20]);
  };

  const toggleSkip = () => update(d => setLog(d, key, h.id, { skipped: !skipped }));
  const editNote = () => {
    const note = prompt(`Note for "${h.title}"`, l?.note || '');
    if (note !== null) update(d => setLog(d, key, h.id, { note: note.trim() }));
  };

  const meta: string[] = [];
  if (h.time) meta.push(fmtTime(h.time));
  if (h.type === 'quantitative') meta.push(`${fmtNum(value)} / ${fmtNum(r.target)} ${h.unit}`.trim());
  if (h.type === 'timer') meta.push(`${fmtNum(Math.floor(value))} / ${fmtNum(r.target)} min`);
  if (h.type === 'limit') meta.push(`${fmtNum(value)} of max ${fmtNum(r.target)} ${h.unit}`.trim());
  if (r.schedule.kind === 'weekly') meta.push(`${weekCount(s, h, date)}/${r.schedule.times} this week`);
  if (h.description) meta.push(h.description);

  const showBar = h.type !== 'boolean' && !skipped;
  const barRatio = clamp(value / (r.target || 1), 0, 1);
  const rowCls = ['habit-row', done && !skipped && 'done', skipped && 'skipped', over && 'over'].filter(Boolean).join(' ');

  return (
    <li className={rowCls} style={{ '--c': h.color } as React.CSSProperties}>
      {h.type === 'limit' ? (
        <div className={`check static ${over ? 'over' : 'ok'}`} title={over ? 'Over the limit' : 'Within the limit'}>{over ? '!' : '≤'}</div>
      ) : (
        <button
          className={`check${done ? ' on' : ''}${popId === h.id ? ' pop' : ''}`}
          aria-pressed={done}
          disabled={future || skipped}
          aria-label={`${done ? 'Undo' : 'Complete'} ${h.title}`}
          title={future ? "Future days can't be completed yet" : undefined}
          onClick={toggleDone}
        >
          <CheckIcon />
        </button>
      )}

      <div className="row-body">
        <div className="row-title">
          {h.icon && <span className="row-icon">{h.icon}</span>}
          <span className="name">{h.title}</span>
          {skipped && <span className="tag">Skipped</span>}
        </div>
        {meta.length > 0 && <div className="row-meta">{meta.join(' · ')}</div>}
        {l?.note && <div className="row-note">“{l.note}”</div>}
        {showBar && <div className={`row-bar${over ? ' over' : ''}`}><span style={{ width: `${barRatio * 100}%` }} /></div>}
      </div>

      <div className="row-controls">
        {!skipped && (h.type === 'quantitative' || h.type === 'limit') && (
          <div className="stepper">
            <button aria-label={`Decrease ${h.title}`} disabled={future || value <= 0} onClick={() => bump(-1)}>−</button>
            <button className="plus" aria-label={`Add ${fmtNum(h.step)} ${h.unit}`} disabled={future} onClick={() => bump(1)}>+{fmtNum(h.step)}</button>
          </div>
        )}
        {!skipped && h.type === 'timer' && !done && (
          <button className={`timer-btn${running ? ' running' : ''}`} disabled={future} onClick={() => (running ? pauseTimer(h.id) : startTimer(h, key))}>
            <PlayIcon playing={running} />
            <span>{fmtClock(r.target - value)}</span>
          </button>
        )}
        {!future && (
          <details className="menu">
            <summary aria-label={`More options for ${h.title}`}>⋯</summary>
            <div className="menu-pop">
              <button onClick={e => { closeMenu(e); toggleSkip(); }}>{skipped ? 'Undo skip' : 'Skip this day'}</button>
              <button onClick={e => { closeMenu(e); editNote(); }}>{l?.note ? 'Edit note' : 'Add note'}</button>
              <button onClick={e => { closeMenu(e); openDialog(h); }}>Edit habit</button>
            </div>
          </details>
        )}
      </div>
    </li>
  );
}
