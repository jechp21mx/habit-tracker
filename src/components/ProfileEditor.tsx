'use client';

import { useState } from 'react';
import { getSupabase } from '@/lib/supabase';
import { AVATARS, fallbackName, saveProfile, type Profile } from '@/lib/social';

/** Display name + emoji avatar, shown to people in your groups. */
export function ProfileEditor({ userId, email, profile, onSaved, compact = false }: {
  userId: string;
  email: string;
  profile: Profile | null;
  onSaved: (p: Profile) => void;
  compact?: boolean;
}) {
  const [name, setName] = useState(profile?.displayName || fallbackName(email));
  const [avatar, setAvatar] = useState(profile?.avatar || '🙂');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const p = { userId, displayName: name.trim(), avatar };
      await saveProfile(sb, p);
      onSaved(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={`profile-editor${compact ? ' compact' : ''}`} onSubmit={submit}>
      <label className="field">
        <span>Your name in groups</span>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={40} required autoComplete="nickname" />
      </label>
      <div className="field">
        <span>Avatar</span>
        <div className="avatar-picker">
          {AVATARS.map(a => (
            <button key={a} type="button" aria-pressed={a === avatar} onClick={() => setAvatar(a)}>{a}</button>
          ))}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  );
}
