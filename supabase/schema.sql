-- Habit tracker database schema.
-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to run again: everything uses "if not exists" / "or replace".

-- ---------------------------------------------------------------------------
-- Keeps updated_at current on every change (the app pulls rows changed since its last sync)
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Habits
-- ---------------------------------------------------------------------------
create table if not exists public.habits (
  id                text primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title             text not null default '',
  description       text not null default '',
  type              text not null default 'boolean' check (type in ('boolean', 'quantitative', 'timer', 'limit')),
  unit              text not null default '',
  step              numeric not null default 1,
  color             text not null default '#3d6bff',
  icon              text not null default '',
  category          text not null default '',
  time_window       text not null default 'anytime' check (time_window in ('morning', 'afternoon', 'evening', 'anytime')),
  time              text not null default '',
  created_on        date not null default current_date,
  archived_on       date,
  sort_order        integer not null default 0,
  versions          jsonb not null default '[]'::jsonb,  -- schedule/target history: [{from, schedule, target}]
  client_updated_at bigint not null default 0,           -- device clock (ms) of the last edit, for conflict resolution
  updated_at        timestamptz not null default now(),  -- server clock, for incremental sync
  deleted_at        timestamptz                          -- soft delete so other devices learn about it
);

create index if not exists habits_user_updated on public.habits (user_id, updated_at);

drop trigger if exists habits_updated_at on public.habits;
create trigger habits_updated_at before insert or update on public.habits
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Daily check-ins (one row per habit per day)
-- ---------------------------------------------------------------------------
create table if not exists public.habit_logs (
  habit_id          text not null references public.habits (id) on delete cascade,
  date_key          date not null,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  value             numeric not null default 0,
  completed         boolean not null default false,
  skipped           boolean not null default false,
  note              text not null default '',
  deleted           boolean not null default false,
  client_updated_at bigint not null default 0,
  updated_at        timestamptz not null default now(),
  primary key (habit_id, date_key)
);

create index if not exists habit_logs_user_updated on public.habit_logs (user_id, updated_at);

drop trigger if exists habit_logs_updated_at on public.habit_logs;
create trigger habit_logs_updated_at before insert or update on public.habit_logs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Preferences (one row per user)
-- ---------------------------------------------------------------------------
create table if not exists public.user_prefs (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  prefs             jsonb not null default '{}'::jsonb,
  client_updated_at bigint not null default 0,
  updated_at        timestamptz not null default now()
);

drop trigger if exists user_prefs_updated_at on public.user_prefs;
create trigger user_prefs_updated_at before insert or update on public.user_prefs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: every person can only see and change their own rows
-- ---------------------------------------------------------------------------
alter table public.habits     enable row level security;
alter table public.habit_logs enable row level security;
alter table public.user_prefs enable row level security;

drop policy if exists "Own habits" on public.habits;
create policy "Own habits" on public.habits
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Own logs" on public.habit_logs;
create policy "Own logs" on public.habit_logs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = (select auth.uid()))
  );

drop policy if exists "Own prefs" on public.user_prefs;
create policy "Own prefs" on public.user_prefs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
