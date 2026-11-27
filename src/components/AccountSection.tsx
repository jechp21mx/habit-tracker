'use client';

import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';
import { fetchProfile, type Profile } from '@/lib/social';
import { ProfileEditor } from './ProfileEditor';
import { useApp } from './HabitApp';
import { Setting } from './ui';

function timeAgo(ms: number | null) {
  if (!ms) return 'not yet';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s} seconds ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const STATUS_TEXT = {
  syncing: 'Syncing…',
  synced: 'Up to date.',
  offline: "You're offline. Changes are saved on this device and will sync when you're back online.",
  error: "Couldn't reach the cloud. Your changes are saved on this device and will retry automatically.",
  'signed-out': '',
  disabled: '',
} as const;

export function AccountSection() {
  const { account, toast } = useApp();
  const [editingPassword, setEditingPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [editingProfile, setEditingProfile] = useState(false);
  const userId = account.user?.id;

  useEffect(() => {
    const sb = getSupabase();
    if (!sb || !userId) return;
    fetchProfile(sb, userId).then(setProfile).catch(() => setProfile(null));
  }, [userId]);

  if (!account.configured) {
    return (
      <section className="card settings-group">
        <h2>Account</h2>
        <Setting title="Cloud sync" desc="Cloud sync isn't set up for this copy of the app. Your habits are saved in this browser." />
      </section>
    );
  }
  if (!account.user) return null; // signed-out visitors see the sign-in page instead

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb) return;
    setBusy(true);
    setError(null);
    const { error: err } = await sb.auth.updateUser({ password });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setPassword('');
    setEditingPassword(false);
    toast('Password saved. You can now sign in with it on any device.');
  };

  return (
    <section className="card settings-group">
      <h2>Account</h2>
      <Setting title="Signed in" desc={account.user.email}>
        <button className="btn small" onClick={() => void account.signOut()}>Sign out</button>
      </Setting>

      <div className="setting account-password">
        <div>
          <div className="name">Group profile</div>
          <p className="muted small">
            {profile?.displayName ? <>{profile.avatar} {profile.displayName}. This is how friends in your groups see you.</> : 'Pick the name and emoji friends in your groups will see.'}
          </p>
          {editingProfile && account.user && (
            <ProfileEditor
              compact userId={account.user.id} email={account.user.email} profile={profile ?? null}
              onSaved={p => { setProfile(p); setEditingProfile(false); toast('Profile saved'); }}
            />
          )}
        </div>
        {!editingProfile && <button className="btn small" onClick={() => setEditingProfile(true)}>Edit</button>}
      </div>

      <div className="setting account-password">
        <div>
          <div className="name">Password</div>
          <p className="muted small">
            Optional. A password lets you sign in without waiting for an email, including inside the installed iPhone app.
          </p>
          {editingPassword && (
            <form className="signin-form" onSubmit={savePassword}>
              <input
                type={show ? 'text' : 'password'} required minLength={8} autoComplete="new-password"
                placeholder="New password (8+ characters)" value={password} onChange={e => setPassword(e.target.value)}
                aria-label="New password"
              />
              <button type="button" className="btn small ghost" onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            </form>
          )}
          {error && <p className="error">{error}</p>}
        </div>
        {!editingPassword && (
          <button className="btn small" onClick={() => { setEditingPassword(true); setError(null); }}>Set or change</button>
        )}
      </div>

      <Setting
        title="Cloud sync"
        desc={<>
          {STATUS_TEXT[account.status]}
          {account.status !== 'syncing' && <> Last synced {timeAgo(account.lastSyncedAt)}.</>}
          {account.pending > 0 && account.status !== 'synced' && <> {account.pending} change{account.pending === 1 ? '' : 's'} waiting to upload.</>}
        </>}
      >
        <button className="btn small" disabled={account.status === 'syncing'} onClick={account.syncNow}>Sync now</button>
      </Setting>
    </section>
  );
}
