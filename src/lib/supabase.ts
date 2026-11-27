import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// These are public values (safe in the browser). Row Level Security in the database
// is what keeps each person's data private. Set them in .env.local and in Vercel.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const syncConfigured = Boolean(url && key);

let client: SupabaseClient | null = null;

/** The Supabase client, or null when cloud sync isn't configured (the app then works local-only). */
export function getSupabase(): SupabaseClient | null {
  if (!syncConfigured) return null;
  client ??= createClient(url!, key!, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}
