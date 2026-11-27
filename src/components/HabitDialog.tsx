'use client';

import { useEffect, useRef, useState } from 'react';
import { clamp, todayKey, uid, windowFor } from '@/lib/dates';
import { ALL_DAYS, COLORS, currentRule, DAY_SHORT, normalizeHabit, TEMPLATES, TYPE_INFO, weekOrder } from '@/lib/model';
import type { Habit, HabitTemplate, HabitType, Schedule, TimeWindow } from '@/lib/types';
import { useApp } from './HabitApp';

type SKind = Schedule['kind'];
interface Form {
  icon: string; title: string; description: string; type: HabitType;
  target: string; unit: string; step: string;
  skind: SKind; days: number[]; times: string; every: string;
  timeWindow: TimeWindow; time: string; category: string; start: string; color: string; shared: boolean;
}

function formFrom(src: Partial<HabitTemplate & Habit> & { target?: number; schedule?: Schedule }, colorIndex: number): Form {
  const sc: Schedule = src.schedule || { kind: 'days', days: [...ALL_DAYS] };
  return {
    icon: src.icon || '',
    title: src.title || '',
    description: src.description || '',
    type: src.type || 'boolean',
    target: src.target != null && src.type !== 'boolean' ? String(src.target) : '',
    unit: src.unit || '',
    step: String(src.step ?? 1),
    skind: sc.kind,
    days: sc.kind === 'days' ? [...sc.days] : [...ALL_DAYS],
    times: String(sc.kind === 'weekly' ? sc.times : 3),
    every: String(sc.kind === 'interval' ? sc.every : 2),
    timeWindow: src.timeWindow || 'anytime',
    time: src.time || '',
    category: src.category || '',
    start: todayKey(),
    color: src.color || COLORS[colorIndex % COLORS.length],
    shared: src.shared ?? false,
  };
}

export function HabitDialog({ open, habit, template, onClose }: {
  open: boolean; habit: Habit | null; template: HabitTemplate | null; onClose: () => void;
}) {
  const { s, update, toast } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState<Form>(() => {
    if (habit) {
      const r = currentRule(habit);
      return formFrom({ ...habit, schedule: r.schedule, target: r.target }, 0);
    }
    return formFrom(template || {}, s.habits.length);
  });
  const [errors, setErrors] = useState<{ target?: boolean; days?: boolean }>({});
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(prev => ({ ...prev, [k]: v }));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      if (!template) titleRef.current?.focus();
    } else if (!open && d.open) d.close();
  }, [open, template]);

  // Weekly quotas don't make sense for limits
  useEffect(() => {
    if (f.type === 'limit' && f.skind === 'weekly') set('skind', 'days');
  }, [f.type, f.skind]);

  const categories = [...new Set(s.habits.map(h => h.category).filter(Boolean))];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = f.title.trim();
    if (!title) { titleRef.current?.focus(); return; }
    const target = f.type === 'boolean' ? 1 : Number(f.target);
    if (f.type !== 'boolean' && !(target > 0)) { setErrors({ target: true }); return; }
    if (f.skind === 'days' && !f.days.length) { setErrors({ days: true }); return; }

    const tKey = todayKey();
    const cur = habit ? currentRule(habit) : null;
    let schedule: Schedule;
    if (f.skind === 'days') schedule = { kind: 'days', days: [...f.days].sort() };
    else if (f.skind === 'weekly') schedule = { kind: 'weekly', times: clamp(Math.round(Number(f.times) || 1), 1, 7) };
    else {
      const anchor = cur?.schedule.kind === 'interval' ? cur.schedule.anchor : habit ? tKey : f.start || tKey;
      schedule = { kind: 'interval', every: clamp(Math.round(Number(f.every) || 2), 2, 365), anchor };
    }
    const timeWindow: TimeWindow = f.time && f.timeWindow === 'anytime' ? windowFor(f.time) : f.timeWindow;
    const fields = {
      title, type: f.type, time: f.time, timeWindow, color: f.color,
      description: f.description.trim(),
      unit: f.type === 'timer' ? 'min' : f.unit.trim(),
      step: Number(f.step) > 0 ? Number(f.step) : 1,
      icon: f.icon.trim(),
      category: f.category.trim(),
      shared: f.shared,
    };

    update(d => {
      if (habit) {
        const h = d.habits.find(x => x.id === habit.id)!;
        Object.assign(h, fields);
        // Schedule/target changes apply from today on, so past consistency stays accurate
        if (cur && (JSON.stringify(cur.schedule) !== JSON.stringify(schedule) || cur.target !== target)) {
          const from = tKey < h.createdAt ? h.createdAt : tKey;
          const last = h.versions[h.versions.length - 1];
          if (last.from === from) Object.assign(last, { schedule, target });
          else h.versions.push({ from, schedule, target });
        }
      } else {
        const start = f.start || tKey;
        d.habits.push(normalizeHabit({
          ...fields, id: uid(), createdAt: start,
          order: Math.max(-1, ...d.habits.map(h => h.order)) + 1,
          versions: [{ from: start, schedule, target }],
        }));
      }
    });
    toast(habit ? 'Habit updated' : 'Habit added');
    onClose();
  };

  const presets: Record<string, number[]> = { 'Every day': ALL_DAYS, Weekdays: [1, 2, 3, 4, 5], Weekends: [0, 6] };

  return (
    <dialog ref={ref} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h2>{habit ? 'Edit habit' : 'New habit'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>

        {!habit && (
          <div className="templates">
            <span className="muted small">Quick start</span>
            {TEMPLATES.map(t => (
              <button key={t.title} type="button" className="chip" onClick={() => { setF(formFrom(t, s.habits.length)); setErrors({}); }}>
                {t.icon} {t.title}
              </button>
            ))}
          </div>
        )}

        <div className="row">
          <label className="field icon-field"><span>Icon</span>
            <input value={f.icon} onChange={e => set('icon', e.target.value)} maxLength={4} placeholder="✦" autoComplete="off" />
          </label>
          <label className="field grow"><span>Name</span>
            <input ref={titleRef} value={f.title} onChange={e => set('title', e.target.value)} required maxLength={60} placeholder="e.g. Read" autoComplete="off" />
          </label>
        </div>
        <label className="field"><span>Details <em>optional</em></span>
          <input value={f.description} onChange={e => set('description', e.target.value)} maxLength={140} placeholder="e.g. Fiction, before bed" autoComplete="off" />
        </label>

        <fieldset>
          <legend>Type</legend>
          <div className="segmented">
            {(Object.keys(TYPE_INFO) as HabitType[]).map(t => (
              <label key={t}>
                <input type="radio" name="type" checked={f.type === t} onChange={() => { set('type', t); setErrors({}); }} />
                <span>{TYPE_INFO[t].label}</span>
              </label>
            ))}
          </div>
          <p className="hint">{TYPE_INFO[f.type].hint}</p>
        </fieldset>

        {f.type !== 'boolean' && (
          <>
            <div className="row">
              <label className="field"><span>{{ quantitative: 'Daily target', timer: 'Minutes', limit: 'At most' }[f.type]}</span>
                <input type="number" min={0} step="any" inputMode="decimal" value={f.target} onChange={e => { set('target', e.target.value); setErrors({}); }} />
              </label>
              {f.type !== 'timer' && (
                <>
                  <label className="field"><span>Unit</span>
                    <input value={f.unit} onChange={e => set('unit', e.target.value)} maxLength={12} placeholder="ml, pages…" autoComplete="off" />
                  </label>
                  <label className="field"><span>Each tap adds</span>
                    <input type="number" min={0.1} step="any" inputMode="decimal" value={f.step} onChange={e => set('step', e.target.value)} />
                  </label>
                </>
              )}
            </div>
            {errors.target && <p className="error">Enter a target above 0.</p>}
          </>
        )}

        <fieldset>
          <legend>Schedule</legend>
          <div className="segmented">
            {([['days', 'Specific days'], ['weekly', 'Times / week'], ['interval', 'Every N days']] as [SKind, string][]).map(([k, label]) => {
              const disabled = k === 'weekly' && f.type === 'limit';
              return (
                <label key={k} className={disabled ? 'disabled' : undefined}>
                  <input type="radio" name="skind" checked={f.skind === k} disabled={disabled} onChange={() => { set('skind', k); setErrors({}); }} />
                  <span>{label}</span>
                </label>
              );
            })}
          </div>
          {f.skind === 'days' && (
            <div className="sched">
              <div className="day-picker">
                {weekOrder(s).map(d => (
                  <button
                    key={d} type="button" aria-pressed={f.days.includes(d)}
                    onClick={() => { set('days', f.days.includes(d) ? f.days.filter(x => x !== d) : [...f.days, d]); setErrors({}); }}
                  >
                    {DAY_SHORT[d].slice(0, 2)}
                  </button>
                ))}
              </div>
              <div className="quick-days">
                {Object.entries(presets).map(([label, days]) => (
                  <button key={label} type="button" className="link" onClick={() => { set('days', [...days]); setErrors({}); }}>{label}</button>
                ))}
              </div>
            </div>
          )}
          {f.skind === 'weekly' && (
            <div className="sched inline-field">
              <input type="number" min={1} max={7} inputMode="numeric" value={f.times} onChange={e => set('times', e.target.value)} />
              <span>times per week, on any days</span>
            </div>
          )}
          {f.skind === 'interval' && (
            <div className="sched inline-field">
              <span>Every</span>
              <input type="number" min={2} max={365} inputMode="numeric" value={f.every} onChange={e => set('every', e.target.value)} />
              <span>days</span>
            </div>
          )}
          {errors.days && <p className="error">Pick at least one day.</p>}
        </fieldset>

        <div className="row">
          <label className="field grow"><span>Time of day</span>
            <select value={f.timeWindow} onChange={e => set('timeWindow', e.target.value as TimeWindow)}>
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
              <option value="anytime">Anytime</option>
            </select>
          </label>
          <label className="field"><span>Time <em>optional</em></span>
            <input type="time" value={f.time} onChange={e => set('time', e.target.value)} />
          </label>
        </div>
        <div className="row">
          <label className="field grow"><span>Category <em>optional</em></span>
            <input list="categoryList" value={f.category} onChange={e => set('category', e.target.value)} maxLength={24} placeholder="Health, Mind…" autoComplete="off" />
            <datalist id="categoryList">{categories.map(c => <option key={c} value={c} />)}</datalist>
          </label>
          {!habit && (
            <label className="field"><span>Starts</span>
              <input type="date" value={f.start} onChange={e => set('start', e.target.value)} />
            </label>
          )}
        </div>

        <label className="share-toggle">
          <span>
            <strong>Share with my groups</strong>
            <small>Friends in your groups can see this habit, your progress on it, and cheer you on.</small>
          </span>
          <input type="checkbox" className="switch" checked={f.shared} onChange={e => set('shared', e.target.checked)} />
        </label>

        <fieldset>
          <legend>Color</legend>
          <div className="color-picker">
            {COLORS.map(c => (
              <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={c === f.color} style={{ background: c }} onClick={() => set('color', c)} />
            ))}
          </div>
        </fieldset>

        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save habit</button>
        </div>
      </form>
    </dialog>
  );
}
