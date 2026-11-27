'use client';

import { TEMPLATES, TYPE_INFO, targetText } from '@/lib/model';
import type { HabitTemplate } from '@/lib/types';

export function Ring({ ratio, size = 76, label }: { ratio: number; size?: number; label?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} />
        <circle className="ring-fill" cx={size / 2} cy={size / 2} r={r} strokeDasharray={c} strokeDashoffset={c * (1 - ratio)} />
      </svg>
      <span className="ring-label">{label ?? `${Math.round(ratio * 100)}%`}</span>
    </div>
  );
}

export function EmptyState({ title, text, onPick, onCustom }: {
  title: string;
  text: string;
  onPick: (t: HabitTemplate) => void;
  onCustom: () => void;
}) {
  return (
    <div className="empty-state">
      <h3>{title}</h3>
      <p>{text}</p>
      <div className="template-grid">
        {TEMPLATES.map(t => (
          <button key={t.title} className="template" onClick={() => onPick(t)}>
            <span className="template-icon">{t.icon}</span>
            <span>{t.title}</span>
            <small>{t.type === 'boolean' ? TYPE_INFO.boolean.label : targetText(t, t.target ?? 1)}</small>
          </button>
        ))}
      </div>
      <button className="btn primary" onClick={onCustom}>Create your own</button>
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend">
      Less {['l0', 'l1', 'l2', 'l3', 'l4'].map(l => <i key={l} className={l} />)} More
      <i className="vac" /> Vacation
    </div>
  );
}

export function Tile({ label, value, sub, ratio }: { label: string; value: string; sub: string; ratio: number | null }) {
  return (
    <div className="tile">
      <span className="tile-label">{label}</span>
      <strong className="tile-value">{value}</strong>
      <span className="tile-sub">{sub}</span>
      {ratio != null && <span className="tile-bar"><span style={{ width: `${ratio * 100}%` }} /></span>}
    </div>
  );
}

export function Setting({ title, desc, children }: { title: string; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="setting">
      <div>
        <div className="name">{title}</div>
        {desc && <p className="muted small">{desc}</p>}
      </div>
      {children}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input type="checkbox" className="switch" checked={checked} aria-label={label} onChange={e => onChange(e.target.checked)} />;
}

/** Close the surrounding "⋯" menu after choosing an option. */
export const closeMenu = (e: React.MouseEvent<HTMLElement>) => e.currentTarget.closest('details')?.removeAttribute('open');
