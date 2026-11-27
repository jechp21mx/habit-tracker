'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { fmtNum, today, toKey } from '@/lib/dates';
import { dueOn, getLog, isDone, rule } from '@/lib/model';
import { getSupabase } from '@/lib/supabase';
import {
  addCheer, CHEER_ICON, CHEERS, createGroup, fetchGroupData, fetchMyGroups, fetchProfile, groupStreak, inviteLink,
  joinGroup, leaveGroup, mySharedState, removeCheer, resetInviteCode, todayProgress, weekRate,
  type CheerEmoji, type Group, type GroupData, type Member, type Profile,
} from '@/lib/social';
import { pctText } from '@/lib/dates';
import type { AppState, Habit } from '@/lib/types';
import { useApp } from './HabitApp';
import { ProfileEditor } from './ProfileEditor';
import { closeMenu, Ring } from './ui';

const SELECTED_KEY = 'habit-tracker-group';

export function GroupView() {
  const { s, account, toast } = useApp();
  const sb = getSupabase();
  const me = account.user?.id ?? '';
  const email = account.user?.email ?? '';

  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [data, setData] = useState<GroupData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'view' | 'create' | 'join'>('view');
  const [tick, setTick] = useState(0);

  // Load profile + groups
  useEffect(() => {
    if (!sb || !me) return;
    let cancelled = false;
    (async () => {
      try {
        const [p, gs] = await Promise.all([fetchProfile(sb, me), fetchMyGroups(sb, me)]);
        if (cancelled) return;
        setProfile(p);
        setGroups(gs);
        let saved: string | null = null;
        try { saved = localStorage.getItem(SELECTED_KEY); } catch {}
        setSelectedId(cur => (cur && gs.some(g => g.id === cur) ? cur : gs.find(g => g.id === saved)?.id ?? gs[0]?.id ?? null));
        setError(null);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [sb, me, tick]);

  const group = groups?.find(g => g.id === selectedId) ?? null;

  // Load the selected group's members, shared habits and cheers
  useEffect(() => {
    if (!sb || !group) { setData(null); return; }
    let cancelled = false;
    fetchGroupData(sb, group, me, s.prefs.weekStart)
      .then(d => { if (!cancelled) { setData(d); setError(null); } })
      .catch(e => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; };
    // s.prefs.weekStart is stable enough; refresh on tick for live-ish updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb, group?.id, me, tick]);

  // Refresh when coming back to the app and every 30 seconds while this tab is open
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setTick(t => t + 1); };
    document.addEventListener('visibilitychange', refresh);
    const iv = setInterval(refresh, 30000);
    return () => { document.removeEventListener('visibilitychange', refresh); clearInterval(iv); };
  }, []);

  const selectGroup = (id: string) => {
    setSelectedId(id);
    setData(null);
    try { localStorage.setItem(SELECTED_KEY, id); } catch {}
  };

  const myState = useMemo(() => mySharedState(s), [s]);
  const states = useMemo<Record<string, AppState>>(() => (data ? { ...data.states, [me]: myState } : {}), [data, me, myState]);

  if (!sb || !me) return <p className="empty">Sign in to use groups.</p>;

  const head = (
    <div className="page-head row-between">
      <div>
        <h1>Group</h1>
        <p className="muted">Build habits together and cheer each other on.</p>
      </div>
      {groups && groups.length > 1 && mode === 'view' && (
        <select className="select" value={selectedId ?? ''} onChange={e => selectGroup(e.target.value)} aria-label="Choose group">
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      )}
    </div>
  );

  if (error && !groups) {
    return <>{head}<div className="banner">Couldn't load groups: {error}. <button className="link" onClick={() => setTick(t => t + 1)}>Try again</button></div></>;
  }
  if (profile === undefined || groups === null) return <>{head}<p className="empty">Loading…</p></>;

  // Step 1: choose how friends see you
  if (!profile?.displayName) {
    return (
      <>
        {head}
        <section className="card">
          <div className="card-head"><h2>First, how should friends see you?</h2></div>
          <ProfileEditor userId={me} email={email} profile={profile} onSaved={p => { setProfile(p); toast('Profile saved'); }} />
        </section>
      </>
    );
  }

  // Step 2: create or join a group
  if (!groups.length || mode !== 'view') {
    return (
      <>
        {head}
        <CreateOrJoin
          initial={mode === 'join' ? 'join' : 'create'}
          canCancel={groups.length > 0}
          onCancel={() => setMode('view')}
          onDone={g => {
            setGroups(gs => (gs?.some(x => x.id === g.id) ? gs : [...(gs || []), g]));
            selectGroup(g.id);
            setMode('view');
            setTick(t => t + 1);
          }}
        />
      </>
    );
  }

  if (!group || !data) return <>{head}<p className="empty">Loading your group…</p></>;

  const groupCreated = toKey(new Date(group.createdAt));
  const streak = groupStreak(data.members, states, s.prefs.weekStart, groupCreated);
  const meMember = data.members.find(m => m.userId === me);
  const others = data.members.filter(m => m.userId !== me)
    .sort((a, b) => a.profile.displayName.localeCompare(b.profile.displayName));
  const ordered = [...(meMember ? [meMember] : []), ...others];
  const isCreator = group.createdBy === me;

  const share = async () => {
    const url = inviteLink(group.inviteCode);
    const text = `Join my habit group "${group.name}" so we can keep each other going!`;
    try {
      if (navigator.share) await navigator.share({ title: 'Join my habit group', text, url });
      else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
    } catch {
      // share sheet closed
    }
  };

  const toggleCheer = async (habit: Habit, owner: string, emoji: CheerEmoji) => {
    const dateKey = toKey(today());
    const mine = data.cheers.find(c => c.habitId === habit.id && c.dateKey === dateKey && c.fromUser === me && c.emoji === emoji);
    try {
      if (mine) {
        setData(d => d && { ...d, cheers: d.cheers.filter(c => c.id !== mine.id) });
        await removeCheer(sb, mine.id);
      } else {
        setData(d => d && { ...d, cheers: [...d.cheers, { id: `tmp-${Date.now()}`, habitId: habit.id, dateKey, fromUser: me, toUser: owner, emoji }] });
        await addCheer(sb, { habitId: habit.id, dateKey, fromUser: me, toUser: owner, emoji });
      }
    } catch (e) {
      toast(`Couldn't send that: ${(e as Error).message}`);
    } finally {
      setTick(t => t + 1);
    }
  };

  const streakText = streak.todayDone
    ? 'Everyone checked in today. 🎉'
    : streak.waitingOn.length
      ? `Waiting on ${streak.waitingOn.map(m => (m.userId === me ? 'you' : m.profile.displayName)).join(', ')} today.`
      : 'Share a habit to start the streak.';

  return (
    <>
      {head}

      <section className="card group-hero">
        <div className="group-hero-main">
          <div>
            <h2>{group.name}</h2>
            <div className="avatar-stack" aria-label={`${data.members.length} members`}>
              {ordered.slice(0, 8).map(m => <span key={m.userId} title={m.profile.displayName}>{m.profile.avatar}</span>)}
              <small>{data.members.length} {data.members.length === 1 ? 'member' : 'members'}</small>
            </div>
          </div>
          <div className="streak-badge">
            <span className="streak-num">🔥 {streak.streak}</span>
            <span className="streak-label">day group streak</span>
          </div>
        </div>
        <p className="muted small">{streakText} Everyone gets one grace day a week.</p>
        <div className="btn-row">
          <button className="btn primary small" onClick={share}>Invite friends</button>
          <details className="menu">
            <summary aria-label="Group options">⋯</summary>
            <div className="menu-pop left">
              <button onClick={e => { closeMenu(e); void navigator.clipboard.writeText(group.inviteCode).then(() => toast(`Code copied: ${group.inviteCode}`)); }}>Copy invite code</button>
              {isCreator && (
                <button onClick={async e => {
                  closeMenu(e);
                  if (!confirm('Make a new invite link? The old link and code will stop working.')) return;
                  try { await resetInviteCode(sb, group.id); setTick(t => t + 1); toast('New invite link ready'); } catch (err) { toast((err as Error).message); }
                }}>New invite link</button>
              )}
              <button onClick={e => { closeMenu(e); setMode('create'); }}>Create another group</button>
              <button onClick={e => { closeMenu(e); setMode('join'); }}>Join with a code</button>
              <button className="danger-text" onClick={async e => {
                closeMenu(e);
                if (!confirm(`Leave "${group.name}"? You can rejoin with an invite link.`)) return;
                try {
                  await leaveGroup(sb, group.id, me);
                  setGroups(gs => gs?.filter(g => g.id !== group.id) ?? null);
                  setSelectedId(null);
                  toast(`You left ${group.name}`);
                  setTick(t => t + 1);
                } catch (err) { toast((err as Error).message); }
              }}>Leave group</button>
            </div>
          </details>
        </div>
      </section>

      {myState.habits.length === 0 && (
        <div className="banner">
          You aren&apos;t sharing any habits yet. Edit a habit and turn on <strong>Share with my groups</strong> so friends can follow along.{' '}
          <a href="#habits" className="link">Go to Habits</a>
        </div>
      )}
      {data.members.length === 1 && (
        <div className="banner">It&apos;s just you so far. Tap <strong>Invite friends</strong> to send them a link.</div>
      )}

      <ul className="member-list">
        {ordered.map(m => (
          <MemberCard
            key={m.userId}
            member={m}
            isMe={m.userId === me}
            state={states[m.userId]}
            data={data}
            me={me}
            onCheer={toggleCheer}
          />
        ))}
      </ul>
      {error && <p className="muted small footnote">Last refresh failed: {error}</p>}
    </>
  );
}

function MemberCard({ member, isMe, state, data, me, onCheer }: {
  member: Member; isMe: boolean; state: AppState | undefined; data: GroupData; me: string;
  onCheer: (h: Habit, owner: string, e: CheerEmoji) => void;
}) {
  const t = today();
  const key = toKey(t);
  const st = state;
  const progress = st ? todayProgress(st) : { due: 0, done: 0 };
  const rate = st ? weekRate(st) : null;
  const habits = st ? st.habits.filter(h => dueOn(st, h, t)) : [];
  const notToday = st ? st.habits.filter(h => !dueOn(st, h, t)) : [];

  return (
    <li className="card member-card">
      <div className="member-head">
        <span className="member-avatar">{member.profile.avatar}</span>
        <div className="member-name">
          <strong>{isMe ? 'You' : member.profile.displayName}</strong>
          <span className="muted small">
            {st?.habits.length ? `${st.habits.length} shared habit${st.habits.length === 1 ? '' : 's'} · ${pctText(rate)} this week` : 'Not sharing any habits yet'}
          </span>
        </div>
        {progress.due > 0 && <Ring ratio={progress.done / progress.due} size={48} label={`${progress.done}/${progress.due}`} />}
      </div>

      {habits.length > 0 && (
        <ul className="member-habits">
          {habits.map(h => {
            const done = isDone(st!, h, key);
            const skipped = !!getLog(st!, key, h.id)?.skipped;
            const r = rule(h, key);
            const v = getLog(st!, key, h.id)?.value || 0;
            const detail = h.type === 'quantitative' || h.type === 'limit'
              ? `${fmtNum(v)} / ${fmtNum(r?.target ?? 0)} ${h.unit}`.trim()
              : h.type === 'timer' ? `${fmtNum(Math.floor(v))} / ${fmtNum(r?.target ?? 0)} min` : '';
            const cheers = data.cheers.filter(c => c.habitId === h.id && c.dateKey === key);
            return (
              <li key={h.id} className={`member-habit${done && !skipped ? ' done' : ''}`} style={{ '--c': h.color } as React.CSSProperties}>
                <span className="mh-status" aria-label={skipped ? 'Skipped' : done ? 'Done' : 'Not yet'}>{skipped ? '–' : done ? '✓' : ''}</span>
                <div className="mh-body">
                  <span className="mh-title">{h.icon && `${h.icon} `}{h.title}</span>
                  {(detail || skipped) && <span className="muted small">{skipped ? 'Skipped today' : detail}</span>}
                </div>
                <div className="cheer-row">
                  {CHEERS.map(e => {
                    const count = cheers.filter(c => c.emoji === e).length;
                    const mine = cheers.some(c => c.emoji === e && c.fromUser === me);
                    if (isMe) return count ? <span key={e} className="cheer received" title="Cheers from friends">{CHEER_ICON[e]} {count}</span> : null;
                    return (
                      <button key={e} className={`cheer${mine ? ' mine' : ''}`} aria-pressed={mine} aria-label={`Cheer ${CHEER_ICON[e]}`} onClick={() => onCheer(h, member.userId, e)}>
                        {CHEER_ICON[e]}{count > 0 && <span> {count}</span>}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {notToday.length > 0 && (
        <p className="muted small member-later">Not today: {notToday.map(h => `${h.icon ? `${h.icon} ` : ''}${h.title}`).join(', ')}</p>
      )}
    </li>
  );
}

function CreateOrJoin({ initial, canCancel, onCancel, onDone }: {
  initial: 'create' | 'join'; canCancel: boolean; onCancel: () => void; onDone: (g: Group) => void;
}) {
  const sb = getSupabase()!;
  const { toast } = useApp();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (kind: 'create' | 'join') => {
    setBusy(kind);
    setError(null);
    try {
      const g = kind === 'create' ? await createGroup(sb, name) : await joinGroup(sb, code.replace(/.*#join\//, '').trim());
      toast(kind === 'create' ? `Created ${g.name}` : `You joined ${g.name}`);
      onDone(g);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [sb, name, code, toast, onDone]);

  return (
    <div className="create-join">
      <section className={`card${initial === 'create' ? ' focus' : ''}`}>
        <div className="card-head"><h2>Start a group</h2></div>
        <p className="muted small">Invite friends or family, share the habits you want support with, and keep a streak going together.</p>
        <form className="signin-form" onSubmit={e => { e.preventDefault(); void run('create'); }}>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Group name, e.g. Morning crew" maxLength={60} required aria-label="Group name" />
          <button className="btn primary" disabled={busy !== null}>{busy === 'create' ? 'Creating…' : 'Create group'}</button>
        </form>
      </section>
      <section className={`card${initial === 'join' ? ' focus' : ''}`}>
        <div className="card-head"><h2>Join a friend&apos;s group</h2></div>
        <p className="muted small">Open the invite link they sent you, or paste the link or code here.</p>
        <form className="signin-form" onSubmit={e => { e.preventDefault(); void run('join'); }}>
          <input value={code} onChange={e => setCode(e.target.value)} placeholder="Invite link or code" required aria-label="Invite code" autoCapitalize="none" autoCorrect="off" />
          <button className="btn" disabled={busy !== null}>{busy === 'join' ? 'Joining…' : 'Join'}</button>
        </form>
      </section>
      {error && <p className="error">{error}</p>}
      {canCancel && <button className="link" onClick={onCancel}>← Back to my group</button>}
    </div>
  );
}
