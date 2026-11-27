export type HabitType = 'boolean' | 'quantitative' | 'timer' | 'limit';
export type TimeWindow = 'morning' | 'afternoon' | 'evening' | 'anytime';

export type Schedule =
  | { kind: 'days'; days: number[] }                    // specific weekdays (0 = Sunday)
  | { kind: 'weekly'; times: number }                   // X times per week, any days
  | { kind: 'interval'; every: number; anchor?: string }; // every N days from anchor

/** Schedule + target in effect from a given day on. Keeps past stats accurate when rules change. */
export interface RuleVersion {
  from: string; // YYYY-MM-DD
  schedule: Schedule;
  target: number;
}

export interface Habit {
  id: string;
  title: string;
  description: string;
  type: HabitType;
  unit: string;
  step: number;
  color: string;
  icon: string;
  category: string;
  timeWindow: TimeWindow;
  time: string; // HH:MM or ''
  createdAt: string;
  archivedAt: string | null;
  order: number;
  versions: RuleVersion[];
  /** Visible to people in your groups */
  shared: boolean;
  /** Device time (ms) of the last edit, used to resolve sync conflicts */
  updatedAt?: number;
}

export interface Log {
  value: number;
  completed: boolean;
  skipped: boolean;
  note: string;
  updatedAt: number;
}

export interface Prefs {
  weekStart: number;
  haptics: boolean;
  sound: boolean;
  reminders: boolean;
  quietStart: string;
  quietEnd: string;
  vacation: { from: string } | null;
  vacationRanges: { from: string; to: string }[];
}

export interface AppState {
  version: 2;
  prefs: Prefs;
  habits: Habit[];
  /** logs[dateKey][habitId] */
  logs: Record<string, Record<string, Log>>;
  prefsUpdatedAt?: number;
}

export interface HabitTemplate {
  icon: string;
  title: string;
  type: HabitType;
  target?: number;
  unit?: string;
  step?: number;
  timeWindow: TimeWindow;
  category?: string;
  schedule?: Schedule;
}

export type Tab = 'today' | 'group' | 'insights' | 'habits' | 'settings';
