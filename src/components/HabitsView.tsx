'use client';

import { fmtTime, todayKey } from '@/lib/dates';
import { activeHabits, currentRule, scheduleText, targetText, TYPE_INFO, WINDOWS } from '@/lib/model';
import type { Habit } from '@/lib/types';
import { useApp } from './HabitApp';
import { EmptyState } from './ui';

export function HabitsView() {
  const { s, update, openDialog, toast, cancelTimer } = useApp();
  const active = activeHabits(s);
  const archived = s.habits.filter(h => h.archivedAt).sort((a, b) => (b.archivedAt || '').localeCompare(a.archivedAt || ''));

  const move = (h: Habit, dir: -1 | 1) => update(d => {
    const list = activeHabits(d);
    const i = list.findIndex(x => x.id === h.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((x, n) => { x.order = n; });
  });
  const archive = (h: Habit) => {
    cancelTimer(h.id);
    update(d => { d.habits.find(x => x.id === h.id)!.archivedAt = todayKey(); });
    toast(`Archived "${h.title}"`);
  };
  const restore = (h: Habit) => update(d => {
    const x = d.habits.find(y => y.id === h.id)!;
    x.archivedAt = null;
    x.order = Math.max(-1, ...activeHabits(d).map(y => y.order)) + 1;
  });
  const remove = (h: Habit) => {
    if (!confirm(`Delete "${h.title}" and all of its history? This can't be undone.`)) return;
    cancelTimer(h.id);
    update(d => {
      d.habits = d.habits.filter(x => x.id !== h.id);
      for (const key of Object.keys(d.logs)) {
        delete d.logs[key][h.id];
        if (!Object.keys(d.logs[key]).length) delete d.logs[key];
      }
    });
  };

  const Row = ({ h, i, isArchived }: { h: Habit; i: number; isArchived: boolean }) => {
    const r = currentRule(h);
    const meta = [
      TYPE_INFO[h.type].label,
      targetText(h, r.target),
      scheduleText(s, r.schedule),
      h.time ? fmtTime(h.time) : WINDOWS.find(w => w.id === h.timeWindow)!.label,
    ].filter(Boolean);
    return (
      <li className="lib-row" style={{ '--c': h.color } as React.CSSProperties}>
        <span className="chip-icon">{h.icon || h.title[0].toUpperCase()}</span>
        <div className="row-body">
          <div className="row-title">
            <span className="name">{h.title}</span>
            {h.category && <span className="tag">{h.category}</span>}
            {h.shared && <span className="tag shared">Shared</span>}
          </div>
          <div className="row-meta">{meta.join(' · ')}</div>
          {h.description && <div className="row-meta">{h.description}</div>}
        </div>
        {isArchived ? (
          <div className="lib-actions">
            <button className="btn small" onClick={() => restore(h)}>Restore</button>
            <button className="btn small danger" onClick={() => remove(h)}>Delete</button>
          </div>
        ) : (
          <div className="lib-actions">
            <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(h, -1)}>↑</button>
            <button className="icon-btn" aria-label="Move down" disabled={i === active.length - 1} onClick={() => move(h, 1)}>↓</button>
            <button className="btn small" onClick={() => openDialog(h)}>Edit</button>
            <button className="btn small" onClick={() => archive(h)}>Archive</button>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <div className="page-head row-between">
        <div><h1>Habits</h1><p className="muted">{active.length} active</p></div>
        <button className="btn primary" onClick={() => openDialog()}>New habit</button>
      </div>

      {!s.habits.length ? (
        <EmptyState title="No habits yet" text="Templates are a quick way to start." onPick={t => openDialog(null, t)} onCustom={() => openDialog()} />
      ) : (
        <>
          {active.length
            ? <ul className="rows lib">{active.map((h, i) => <Row key={h.id} h={h} i={i} isArchived={false} />)}</ul>
            : <p className="empty">No active habits. Restore one below or create a new one.</p>}
          {archived.length > 0 && (
            <details className="archived">
              <summary>Archived ({archived.length})</summary>
              <p className="muted small">Archived habits keep their history but stop showing up on Today.</p>
              <ul className="rows lib">{archived.map((h, i) => <Row key={h.id} h={h} i={i} isArchived />)}</ul>
            </details>
          )}
        </>
      )}
    </>
  );
}
