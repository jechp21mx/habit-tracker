// Local persistence. Same keys as the original app, so existing data carries over on the same site.
// In the Supabase phase this becomes the offline cache that syncs with the cloud.
import { defaultState, hydrate, migrateV1 } from './model';
import type { AppState } from './types';

const STORAGE_KEY = 'habit-tracker-v2';
const LEGACY_KEY = 'habit-tracker-v1';

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return hydrate(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return migrateV1(JSON.parse(legacy));
  } catch (e) {
    console.warn('Could not load saved data', e);
  }
  return defaultState();
}

export function saveState(s: AppState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // storage full or blocked (private mode) — the app keeps working in memory
  }
}
