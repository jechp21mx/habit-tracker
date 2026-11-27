'use client';

import { addDays, pctText, sameDay, today } from '@/lib/dates';
import {
  activeHabits, bestWeekday, currentRule, DAY_SHORT, dayStats, dayStatus, habitRate,
  overallRate, scheduleText, startOfWeek, weekOrder,
} from '@/lib/model';
import { useApp } from './HabitApp';
import { Legend, Tile } from './ui';

const WEEKS = 20;

export function InsightsView() {
  const { s, viewMonth, setViewMonth } = useApp();
  const t = today();

  const head = (
    <div className="page-head">
      <h1>Insights</h1>
      <p className="muted">Consistency over time, not perfection. Skips and vacation days never count against you.</p>
    </div>
  );
  if (!s.habits.length) return <>{head}<p className="empty">Add a habit to start seeing patterns here.</p></>;

  const r7 = overallRate(s, 7);
  const r30 = overallRate(s, 30);
  const prev30 = overallRate(s, 30, addDays(t, -30));
  const ts = dayStats(s, t);
  const best = bestWeekday(s);
  let trend = 'Last 30 days';
  if (r30 != null && prev30 != null) {
    const d = Math.round((r30 - prev30) * 100);
    trend = d === 0 ? 'Same as the 30 days before' : `${d > 0 ? '↑' : '↓'} ${Math.abs(d)} pts vs. the 30 days before`;
  }

  const heatStart = addDays(startOfWeek(s, t), -(WEEKS - 1) * 7);
  const leading = (viewMonth.getDay() - s.prefs.weekStart + 7) % 7;
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const shiftMonth = (n: number) => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + n, 1));

  return (
    <>
      {head}
      <div className="tiles">
        <Tile label="7-day consistency" value={pctText(r7)} sub="Last 7 days" ratio={r7} />
        <Tile label="30-day consistency" value={pctText(r30)} sub={trend} ratio={r30} />
        <Tile label="Today" value={`${ts.done}/${ts.due}`} sub="habits done" ratio={ts.due ? ts.done / ts.due : null} />
        <Tile label="Best day" value={best ? DAY_SHORT[best.day] : '—'} sub={best ? `${pctText(best.rate)} done on average` : 'Not enough data yet'} ratio={null} />
      </div>

      <div className="insight-grid">
        <section className="card">
          <div className="card-head"><h2>Last {WEEKS} weeks</h2></div>
          <div className="heat-wrap">
            <div className="heat-days">
              {weekOrder(s).map((d, i) => <span key={d}>{i % 2 === 0 ? DAY_SHORT[d][0] : ''}</span>)}
            </div>
            <div className="heatmap" role="grid" aria-label={`Daily completion, last ${WEEKS} weeks`}>
              {Array.from({ length: WEEKS * 7 }, (_, i) => {
                const d = addDays(heatStart, i);
                return d > t ? <span key={i} className="cell blank" /> : <DayCell key={i} d={d} cls="cell" />;
              })}
            </div>
          </div>
          <Legend />
        </section>

        <section className="card">
          <div className="card-head">
            <button className="icon-btn" aria-label="Previous month" onClick={() => shiftMonth(-1)}>‹</button>
            <h2>{viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
            <button className="icon-btn" aria-label="Next month" onClick={() => shiftMonth(1)}>›</button>
          </div>
          <div className="cal-weekdays">{weekOrder(s).map(d => <span key={d}>{DAY_SHORT[d].slice(0, 2)}</span>)}</div>
          <div className="calendar">
            {Array.from({ length: leading }, (_, i) => <span key={`pad${i}`} className="cal-day pad" />)}
            {Array.from({ length: daysInMonth }, (_, i) => (
              <DayCell key={i} d={new Date(viewMonth.getFullYear(), viewMonth.getMonth(), i + 1)} cls="cal-day" text={String(i + 1)} />
            ))}
          </div>
          <Legend />
        </section>
      </div>

      <section className="card">
        <div className="card-head"><h2>By habit</h2><span className="muted small">Last 14 days</span></div>
        <ul className="insight-habits">
          {activeHabits(s).map(h => {
            const a = habitRate(s, h, 7);
            const b = habitRate(s, h, 30);
            const p = habitRate(s, h, 30, addDays(t, -30));
            const arrow = b && p ? (b.rate > p.rate + 0.05 ? '↑' : b.rate < p.rate - 0.05 ? '↓' : '→') : '';
            return (
              <li key={h.id} style={{ '--c': h.color } as React.CSSProperties}>
                <div className="ih-name">
                  <span className="chip-icon">{h.icon || h.title[0].toUpperCase()}</span>
                  <div>
                    <div className="name">{h.title}</div>
                    <div className="row-meta">{scheduleText(s, currentRule(h).schedule)}</div>
                  </div>
                </div>
                <div className="dots">
                  {Array.from({ length: 14 }, (_, i) => {
                    const d = addDays(t, i - 13);
                    return <span key={i} className={`dot-${dayStatus(s, h, d)}`} title={d.toDateString()} />;
                  })}
                </div>
                <div className="ih-stat"><strong>{pctText(a?.rate)}</strong><small>7 days</small></div>
                <div className="ih-stat">
                  <strong>{pctText(b?.rate)}{arrow && <span className="arrow"> {arrow}</span>}</strong>
                  <small>30 days</small>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function DayCell({ d, cls, text }: { d: Date; cls: string; text?: string }) {
  const { s, selected, goDay } = useApp();
  const t = today();
  const st = dayStats(s, d);
  const future = d > t;
  const lvl = st.vac ? 'vac' : !future && st.due ? `l${Math.round((st.done / st.due) * 4)}` : 'none';
  const classes = [cls, lvl, future && 'future', sameDay(d, t) && 'is-today', sameDay(d, selected) && 'selected'].filter(Boolean).join(' ');
  const desc = st.vac ? 'vacation' : st.due ? `${st.done} of ${st.due} done` : 'nothing scheduled';
  return (
    <button className={classes} title={`${d.toDateString()}: ${desc}`} aria-label={`${d.toDateString()}: ${desc}`} onClick={() => goDay(d)}>
      {text}
    </button>
  );
}
