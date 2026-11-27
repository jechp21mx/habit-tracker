'use client';

import { useState } from 'react';
import { getSupabase } from '@/lib/supabase';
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
  synced: 'Up to date',
  offline: "You're offline. Changes are saved on this device and will sync when you're back online.",
  error: "Couldn't reach the cloud. Your changes are saved on this device and will retry automatically.",
  'signed-out': '',
  disabled: '',
} as const;

export function AccountSection() {
  const { account, toast } = useApp();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!account.configured) {
    return (
      <section className="card settings-group">
        <h2>Account</h2>
        <Setting title="Cloud sync" desc="Cloud sync isn't set up for this copy of the app yet. Your habits are saved in this browser." />
      </section>
    );
  }

  if (account.user) {
    return (
      <section className="card settings-group">
        <h2>Account</h2>
        <Setting title="Signed in" desc={account.user.email}>
          <button className="btn small" onClick={() => void account.signOut()}>Sign out</button>
        </Setting>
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

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb || !email.trim()) return;
    setBusy(true);
    setError(null);
    const { error: err } = await sb.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setStep('code');
    toast('Check your email');
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb || code.trim().length < 6) return;
    setBusy(true);
    setError(null);
    const { error: err } = await sb.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setCode('');
    setStep('email');
    toast('Signed in. Syncing your habits…');
  };

  return (
    <section className="card settings-group">
      <h2>Account</h2>
      <div className="setting account-signin">
        <div>
          <div className="name">Sync across your devices</div>
          <p className="muted small">
            Sign in to back up your habits and use them on your phone and computer.
            Your current habits come with you. No password needed.
          </p>
          {step === 'email' ? (
            <form className="signin-form" onSubmit={sendCode}>
              <input
                type="email" required autoComplete="email" inputMode="email" placeholder="you@example.com"
                value={email} onChange={e => setEmail(e.target.value)} aria-label="Email address"
              />
              <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a code'}</button>
            </form>
          ) : (
            <form className="signin-form" onSubmit={verify}>
              <input
                required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={10}
                placeholder="Code from the email" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
                aria-label="Sign-in code"
              />
              <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
            </form>
          )}
          {step === 'code' && (
            <p className="muted small">
              We sent a code to {email}. You can also tap the link in the email if you opened it on this device.{' '}
              <button className="link" onClick={() => { setStep('email'); setError(null); }}>Use a different email</button>
            </p>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    </section>
  );
}
