// Friend groups: profiles, groups, shared habits, cheers and the group streak.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, today, toKey } from './dates';
import { defaultState, dueOn, habitRate, isDone, startOfWeek, getLog } from './model';
import { fromHabitRow, type HabitRow } from './sync';
import type { AppState, Habit, Log } from './types';

export const AVATARS = ['🙂', '😎', '🦊', '🐼', '🐯', '🦁', '🐸', '🐙', '🦄', '🌻', '⚡', '🚀', '🏃', '🧘', '📚', '🎧'];
// Stored as plain words (emoji characters can be encoded in several ways, which breaks exact matching)
export const CHEERS = ['clap', 'fire', 'muscle', 'heart'] as const;
export type CheerEmoji = (typeof CHEERS)[number];
export const CHEER_ICON: Record<CheerEmoji, string> = { clap: '👏', fire: '🔥', muscle: '💪', heart: '❤️' };

export interface Profile { userId: string; displayName: string; avatar: string }
export interface Group { id: string; name: string; inviteCode: string; createdBy: string; createdAt: string }
export interface Member { userId: string; joinedOn: string; profile: Profile }
export interface Cheer { id: string; habitId: string; dateKey: string; fromUser: string; toUser: string; emoji: CheerEmoji }
export interface GroupData {
  group: Group;
  members: Member[];
  /** Shared habits + check-ins of the other members, as a mini app state per person */
  states: Record<string, AppState>;
  cheers: Cheer[];
}

const check = <T,>(res: { data: T; error: { message: string } | null }): T => {
  if (res.error) throw new Error(res.error.message);
  return res.data;
};

interface GroupRow { id: string; name: string; invite_code: string; created_by: string; created_at: string }
const toGroup = (r: GroupRow): Group => ({ id: r.id, name: r.name, inviteCode: r.invite_code, createdBy: r.created_by, createdAt: r.created_at });

export const fallbackName = (email: string) => email.split('@')[0] || 'Friend';
export const inviteLink = (code: string) => `${window.location.origin}/#join/${code}`;

// ---------- Profile ----------
export async function fetchProfile(sb: SupabaseClient, userId: string): Promise<Profile | null> {
  const row = check(await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle()) as
    { user_id: string; display_name: string; avatar: string } | null;
  return row ? { userId: row.user_id, displayName: row.display_name, avatar: row.avatar } : null;
}
export async function saveProfile(sb: SupabaseClient, p: Profile) {
  check(await sb.from('profiles').upsert({ user_id: p.userId, display_name: p.displayName.trim(), avatar: p.avatar }));
}

// ---------- Groups ----------
export async function fetchMyGroups(sb: SupabaseClient, userId: string): Promise<Group[]> {
  const memberships = check(await sb.from('group_members').select('group_id').eq('user_id', userId)) as { group_id: string }[];
  if (!memberships.length) return [];
  const rows = check(await sb.from('groups').select('*').in('id', memberships.map(m => m.group_id)).order('created_at')) as GroupRow[];
  return rows.map(toGroup);
}
export async function createGroup(sb: SupabaseClient, name: string): Promise<Group> {
  return toGroup(check(await sb.rpc('create_group', { group_name: name })) as GroupRow);
}
export async function joinGroup(sb: SupabaseClient, code: string): Promise<Group> {
  return toGroup(check(await sb.rpc('join_group', { code })) as GroupRow);
}
export async function leaveGroup(sb: SupabaseClient, groupId: string, userId: string) {
  check(await sb.from('group_members').delete().eq('group_id', groupId).eq('user_id', userId));
}
export async function resetInviteCode(sb: SupabaseClient, groupId: string): Promise<string> {
  return check(await sb.rpc('reset_invite_code', { g: groupId })) as string;
}

// ---------- Everything the Group tab shows ----------
export async function fetchGroupData(sb: SupabaseClient, group: Group, me: string, weekStart: number): Promise<GroupData> {
  const memberRows = check(await sb.from('group_members').select('user_id, joined_at').eq('group_id', group.id)) as
    { user_id: string; joined_at: string }[];
  const ids = memberRows.map(m => m.user_id);
  const profileRows = check(await sb.from('profiles').select('*').in('user_id', ids)) as
    { user_id: string; display_name: string; avatar: string }[];
  const profiles = new Map(profileRows.map(p => [p.user_id, p]));

  const members: Member[] = memberRows.map(m => {
    const p = profiles.get(m.user_id);
    return {
      userId: m.user_id,
      joinedOn: toKey(new Date(m.joined_at)),
      profile: { userId: m.user_id, displayName: p?.display_name || 'Friend', avatar: p?.avatar || '🙂' },
    };
  });

  const others = ids.filter(id => id !== me);
  const habitRows = others.length
    ? check(await sb.from('habits').select('*').in('user_id', others).eq('shared', true).is('deleted_at', null)) as (HabitRow & { user_id: string })[]
    : [];
  const habitIds = habitRows.map(h => h.id);

  // Last ~10 weeks of check-ins: enough for 30-day stats and the group streak
  const since = toKey(addDays(today(), -70));
  const logRows: { habit_id: string; date_key: string; value: number; completed: boolean; skipped: boolean; note: string; client_updated_at: number }[] = [];
  if (habitIds.length) {
    for (let from = 0; ; from += 1000) {
      const page = check(await sb.from('habit_logs')
        .select('habit_id, date_key, value, completed, skipped, note, client_updated_at')
        .in('habit_id', habitIds).gte('date_key', since).eq('deleted', false)
        .range(from, from + 999)) as typeof logRows;
      logRows.push(...page);
      if (page.length < 1000) break;
    }
  }

  const states: Record<string, AppState> = {};
  for (const id of others) states[id] = memberState([], {}, weekStart);
  const owner = new Map<string, string>();
  for (const r of habitRows) {
    states[r.user_id].habits.push(fromHabitRow(r));
    owner.set(r.id, r.user_id);
  }
  for (const r of logRows) {
    const uid = owner.get(r.habit_id);
    if (!uid) continue;
    const log: Log = { value: Number(r.value), completed: r.completed, skipped: r.skipped, note: r.note, updatedAt: Number(r.client_updated_at) };
    (states[uid].logs[r.date_key] ||= {})[r.habit_id] = log;
  }

  const cheerRows = check(await sb.from('cheers').select('*').in('to_user', ids).gte('date_key', toKey(addDays(today(), -7)))) as
    { id: string; habit_id: string; date_key: string; from_user: string; to_user: string; emoji: CheerEmoji }[];
  const cheers = cheerRows.map(c => ({ id: c.id, habitId: c.habit_id, dateKey: c.date_key, fromUser: c.from_user, toUser: c.to_user, emoji: c.emoji }));

  return { group, members, states, cheers };
}

export async function addCheer(sb: SupabaseClient, c: Omit<Cheer, 'id'>) {
  check(await sb.from('cheers').insert({ habit_id: c.habitId, date_key: c.dateKey, from_user: c.fromUser, to_user: c.toUser, emoji: c.emoji }));
}
export async function removeCheer(sb: SupabaseClient, id: string) {
  check(await sb.from('cheers').delete().eq('id', id));
}

// ---------- Stats ----------
export function memberState(habits: Habit[], logs: AppState['logs'], weekStart: number): AppState {
  const s = defaultState();
  s.prefs.weekStart = weekStart;
  s.habits = habits;
  s.logs = logs;
  return s;
}

/** Your own shared habits, as a mini state (from this device's copy). */
export function mySharedState(s: AppState): AppState {
  return memberState(s.habits.filter(h => h.shared && !h.archivedAt), s.logs, s.prefs.weekStart);
}

/** Did this person check in on this day? (null = nothing shared was due, so the day doesn't count for them) */
function checkedIn(st: AppState, d: Date): boolean | null {
  const key = toKey(d);
  const due = st.habits.filter(h => dueOn(st, h, d) && !getLog(st, key, h.id)?.skipped);
  if (!due.length) return null;
  // Limits are "done" just by not going over, so they only count if nothing else was due
  const active = due.filter(h => h.type !== 'limit');
  return (active.length ? active : due).some(h => isDone(st, h, key));
}

export function todayProgress(st: AppState) {
  const key = toKey(today());
  const due = st.habits.filter(h => dueOn(st, h, today()) && !getLog(st, key, h.id)?.skipped);
  return { due: due.length, done: due.filter(h => isDone(st, h, key)).length };
}

export function weekRate(st: AppState) {
  let ok = 0, opp = 0;
  for (const h of st.habits) {
    const r = habitRate(st, h, 7);
    if (r) { ok += r.ok; opp += r.opp; }
  }
  return opp ? ok / opp : null;
}

/**
 * Group streak: consecutive days on which everyone checked in on at least one shared habit.
 * Compassionate rules:
 * - Each person gets one grace day per week, so one rough day doesn't break it for everyone.
 * - Days where someone had nothing shared due don't count against them.
 * - Today only adds to the streak once everyone has checked in; it never breaks it.
 */
export function groupStreak(members: Member[], states: Record<string, AppState>, weekStart: number, groupCreated: string) {
  const t = today();
  const graceUsed = new Map<string, Set<string>>();
  const s0 = memberState([], {}, weekStart);
  let streak = 0;
  let todayDone = false;
  let waitingOn: Member[] = [];
  let graceDays = 0;

  for (let i = 0; i < 400; i++) {
    const d = addDays(t, -i);
    const key = toKey(d);
    if (key < groupCreated) break;
    const weekKey = toKey(startOfWeek(s0, d));
    const results = members
      .filter(m => m.joinedOn <= key && states[m.userId])
      .map(m => ({ m, ok: checkedIn(states[m.userId], d) }))
      .filter(r => r.ok !== null);

    if (!results.length) continue; // nobody had anything due: neutral day
    const missing = results.filter(r => !r.ok).map(r => r.m);

    if (i === 0) {
      todayDone = missing.length === 0;
      waitingOn = missing;
      if (todayDone) streak++;
      continue;
    }

    let broken = false;
    for (const m of missing) {
      const used = graceUsed.get(m.userId) ?? new Set<string>();
      if (used.has(weekKey)) { broken = true; break; }
      used.add(weekKey);
      graceUsed.set(m.userId, used);
      graceDays++;
    }
    if (broken) break;
    streak++;
  }
  return { streak, todayDone, waitingOn, graceDays };
}
