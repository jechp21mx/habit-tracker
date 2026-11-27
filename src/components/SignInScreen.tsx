'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';

type Method = 'code' | 'password';
type PasswordMode = 'signin' | 'signup' | 'forgot';

/** Turns Supabase error messages into plain language. */
function friendly(message: string) {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'That email and password don\'t match. Try again, or reset your password.';
  if (m.includes('email not confirmed')) return 'Please confirm your email first. Check your inbox for the confirmation link.';
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) return 'Too many emails were sent just now. Please wait a few minutes and try again.';
  if (m.includes('token has expired') || m.includes('otp_expired') || m.includes('invalid or has expired')) return 'That code or link has expired or was already used. Request a new one.';
  if (m.includes('password should be')) return message;
  return message;
}

export function SignInScreen() {
  const router = useRouter();
  const sb = getSupabase();
  const recoveryRef = useRef(false);

  const [method, setMethod] = useState<Method>('code');
  const [pwMode, setPwMode] = useState<PasswordMode>('signin');
  const [codeSent, setCodeSent] = useState(false);
  const [recovery, setRecovery] = useState(false);

  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [canResendConfirm, setCanResendConfirm] = useState(false);

  useEffect(() => {
    if (!sb) { router.replace('/'); return; }
    const params = new URLSearchParams(window.location.search);
    if (params.get('reset') === '1') { recoveryRef.current = true; setRecovery(true); }
    const errCode = params.get('error_code');
    if (params.get('error') || errCode) {
      setError(friendly(errCode === 'otp_expired' ? 'otp_expired' : params.get('error_description') || params.get('error') || 'Sign-in failed'));
    }
    if (params.get('error') || errCode) window.history.replaceState(null, '', '/sign-in');

    sb.auth.getSession().then(({ data }) => {
      if (data.session && !recoveryRef.current) router.replace('/');
    });
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') { recoveryRef.current = true; setRecovery(true); return; }
      if (event === 'SIGNED_IN' && session && !recoveryRef.current) router.replace('/');
    });
    return () => sub.subscription.unsubscribe();
  }, [sb, router]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const reset = () => { setError(null); setNotice(null); setCanResendConfirm(false); };
  const run = async (fn: () => Promise<void>) => {
    reset();
    setBusy(true);
    try { await fn(); } catch (e) { setError(friendly((e as Error).message)); } finally { setBusy(false); }
  };
  const check = (err: { message: string } | null) => { if (err) throw new Error(err.message); };

  // ----- Email code / link -----
  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      check((await sb!.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true, emailRedirectTo: `${origin}/sign-in` },
      })).error);
      setCodeSent(true);
      setNotice(`We emailed ${email.trim()}. Enter the code from the email, or open its link on this device.`);
    });
  };
  const verifyCode = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      check((await sb!.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })).error);
      router.replace('/');
    });
  };

  // ----- Password -----
  const passwordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (pwMode === 'signin') {
        const { error: err } = await sb!.auth.signInWithPassword({ email: email.trim(), password });
        if (err?.message.toLowerCase().includes('email not confirmed')) setCanResendConfirm(true);
        check(err);
        router.replace('/');
      } else if (pwMode === 'signup') {
        const { data, error: err } = await sb!.auth.signUp({
          email: email.trim(), password, options: { emailRedirectTo: `${origin}/sign-in` },
        });
        check(err);
        if (data.session) { router.replace('/'); return; }
        setNotice('Almost there! We emailed you a confirmation link. Open it once (on any device), then come back and sign in with your password.');
        setPwMode('signin');
      } else {
        check((await sb!.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${origin}/sign-in?reset=1` })).error);
        setNotice('If that email has an account, we sent a link to set a new password. Open it on this device.');
      }
    });
  };
  const resendConfirmation = () => void run(async () => {
    check((await sb!.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: `${origin}/sign-in` } })).error);
    setNotice('Confirmation email sent again.');
  });

  // ----- New password after a reset link -----
  const setNewPassword = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      check((await sb!.auth.updateUser({ password })).error);
      recoveryRef.current = false;
      router.replace('/');
    });
  };

  const passwordField = (autoComplete: string, label = 'Password') => (
    <label className="field">
      <span>{label}</span>
      <div className="password-wrap">
        <input
          type={showPassword ? 'text' : 'password'} required minLength={8} autoComplete={autoComplete}
          value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters"
        />
        <button type="button" className="link" onClick={() => setShowPassword(v => !v)}>{showPassword ? 'Hide' : 'Show'}</button>
      </div>
    </label>
  );
  const emailField = (
    <label className="field">
      <span>Email</span>
      <input
        type="email" required autoComplete="email" inputMode="email" placeholder="you@example.com"
        value={email} onChange={e => setEmail(e.target.value)}
      />
    </label>
  );

  return (
    <main className="signin-page">
      <div className="signin-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/favicon.svg" alt="" width={56} height={56} className="signin-logo" />
        <h1>Habits</h1>
        <p className="muted">Small steps, every day. Sign in to keep your habits safe and in sync on all your devices.</p>

        {recovery ? (
          <form className="signin-form-stack" onSubmit={setNewPassword}>
            <h2>Choose a new password</h2>
            {passwordField('new-password', 'New password')}
            <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save password and continue'}</button>
          </form>
        ) : (
          <>
            <div className="segmented" role="tablist">
              <label><input type="radio" name="method" checked={method === 'code'} onChange={() => { setMethod('code'); reset(); }} /><span>Email code</span></label>
              <label><input type="radio" name="method" checked={method === 'password'} onChange={() => { setMethod('password'); reset(); }} /><span>Password</span></label>
            </div>

            {method === 'code' ? (
              !codeSent ? (
                <form className="signin-form-stack" onSubmit={sendCode}>
                  {emailField}
                  <button className="btn primary block" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in code'}</button>
                  <p className="muted small center">No password needed. New here? This creates your account.</p>
                </form>
              ) : (
                <form className="signin-form-stack" onSubmit={verifyCode}>
                  <label className="field">
                    <span>Code from the email</span>
                    <input
                      required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={10}
                      className="code-input" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456"
                    />
                  </label>
                  <button className="btn primary block" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Sign in'}</button>
                  <p className="muted small center">
                    <button type="button" className="link" onClick={() => { setCodeSent(false); setCode(''); reset(); }}>Use a different email</button>
                    {' · '}
                    <button type="button" className="link" onClick={e => sendCode(e as unknown as React.FormEvent)}>Send again</button>
                  </p>
                </form>
              )
            ) : (
              <form className="signin-form-stack" onSubmit={passwordSubmit}>
                {emailField}
                {pwMode !== 'forgot' && passwordField(pwMode === 'signup' ? 'new-password' : 'current-password')}
                <button className="btn primary block" disabled={busy}>
                  {busy ? 'One moment…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Email me a reset link' }[pwMode]}
                </button>
                <p className="muted small center">
                  {pwMode === 'signin' && <>
                    <button type="button" className="link" onClick={() => { setPwMode('forgot'); reset(); }}>Forgot password?</button>
                    {' · '}
                    <button type="button" className="link" onClick={() => { setPwMode('signup'); reset(); }}>Create an account</button>
                  </>}
                  {pwMode !== 'signin' && (
                    <button type="button" className="link" onClick={() => { setPwMode('signin'); reset(); }}>Back to sign in</button>
                  )}
                </p>
                {pwMode === 'signup' && (
                  <p className="muted small center">Signed in before with an email code? Use “Forgot password?” to add a password to that account.</p>
                )}
              </form>
            )}
          </>
        )}

        {notice && <p className="signin-notice" role="status">{notice}</p>}
        {error && (
          <p className="error" role="alert">
            {error}{' '}
            {canResendConfirm && <button type="button" className="link" onClick={resendConfirmation}>Resend confirmation email</button>}
          </p>
        )}
      </div>
    </main>
  );
}
