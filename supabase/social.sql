-- Social features: profiles, friend groups, shared habits and cheers.
-- Run AFTER schema.sql, in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again.
--
-- Privacy model:
-- - Habits are private unless the owner turns on "shared".
-- - Shared habits (and their check-ins) are visible only to people who are in a group with the owner.
-- - Profiles (name + emoji) are visible only to yourself and people in your groups.

-- ---------------------------------------------------------------------------
-- Habits: opt-in sharing
-- ---------------------------------------------------------------------------
alter table public.habits add column if not exists shared boolean not null default false;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  avatar       text not null default '🙂' check (char_length(avatar) <= 16),
  updated_at   timestamptz not null default now()
);
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before insert or update on public.profiles
  for each row execute function public.set_updated_at();

create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  created_by  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user on public.group_members (user_id);

create table if not exists public.cheers (
  id         uuid primary key default gen_random_uuid(),
  habit_id   text not null references public.habits (id) on delete cascade,
  date_key   date not null,
  from_user  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  to_user    uuid not null references auth.users (id) on delete cascade,
  emoji      text not null check (emoji in ('clap', 'fire', 'muscle', 'heart')),  -- shown as 👏 🔥 💪 ❤️
  created_at timestamptz not null default now(),
  unique (habit_id, date_key, from_user, emoji)
);
create index if not exists cheers_to_user on public.cheers (to_user, date_key);

-- ---------------------------------------------------------------------------
-- Helper functions used by the privacy rules.
-- "security definer" lets them read group_members without the rules checking themselves in a loop.
-- ---------------------------------------------------------------------------
create or replace function public.is_group_member(g uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = g and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.shares_group_with(other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members a
    join public.group_members b on a.group_id = b.group_id
    where a.user_id = (select auth.uid()) and b.user_id = other
  );
$$;

-- Create a group and add yourself to it in one step
create or replace function public.create_group(group_name text)
returns public.groups language plpgsql security definer set search_path = '' as $$
declare g public.groups;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select count(*) from public.groups where created_by = auth.uid()) >= 20 then
    raise exception 'You can create up to 20 groups';
  end if;
  insert into public.groups (name, created_by) values (trim(group_name), auth.uid()) returning * into g;
  insert into public.group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end;
$$;

-- Join a group with its invite code (codes are only readable by members, so joining goes through here)
create or replace function public.join_group(code text)
returns public.groups language plpgsql security definer set search_path = '' as $$
declare g public.groups;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into g from public.groups where invite_code = trim(code);
  if not found then raise exception 'That invite code doesn''t match any group'; end if;
  if (select count(*) from public.group_members where group_id = g.id) >= 50 then
    raise exception 'This group is full (50 members)';
  end if;
  insert into public.group_members (group_id, user_id) values (g.id, auth.uid()) on conflict do nothing;
  return g;
end;
$$;

-- Give a group a fresh invite code (old links stop working)
create or replace function public.reset_invite_code(g uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare new_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
begin
  update public.groups set invite_code = new_code where id = g and created_by = auth.uid();
  if not found then raise exception 'Only the group creator can do that'; end if;
  return new_code;
end;
$$;

revoke execute on function public.create_group(text), public.join_group(text), public.reset_invite_code(uuid) from public, anon;
grant execute on function public.create_group(text), public.join_group(text), public.reset_invite_code(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.groups        enable row level security;
alter table public.group_members enable row level security;
alter table public.cheers        enable row level security;

-- Profiles
drop policy if exists "Read own and group members' profiles" on public.profiles;
create policy "Read own and group members' profiles" on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or public.shares_group_with(user_id));
drop policy if exists "Create own profile" on public.profiles;
create policy "Create own profile" on public.profiles
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "Update own profile" on public.profiles;
create policy "Update own profile" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Groups (created through create_group)
drop policy if exists "Members read their groups" on public.groups;
create policy "Members read their groups" on public.groups
  for select to authenticated using (public.is_group_member(id));
drop policy if exists "Creator renames group" on public.groups;
create policy "Creator renames group" on public.groups
  for update to authenticated
  using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));
drop policy if exists "Creator deletes group" on public.groups;
create policy "Creator deletes group" on public.groups
  for delete to authenticated using (created_by = (select auth.uid()));

-- Group members (joined through join_group)
drop policy if exists "Members see each other" on public.group_members;
create policy "Members see each other" on public.group_members
  for select to authenticated using (public.is_group_member(group_id));
drop policy if exists "Leave a group or creator removes" on public.group_members;
create policy "Leave a group or creator removes" on public.group_members
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.groups g where g.id = group_id and g.created_by = (select auth.uid()))
  );

-- Friends can read shared habits and their check-ins (owners keep full access via the policies in schema.sql)
drop policy if exists "Group members read shared habits" on public.habits;
create policy "Group members read shared habits" on public.habits
  for select to authenticated
  using (shared and deleted_at is null and public.shares_group_with(user_id));

drop policy if exists "Group members read shared logs" on public.habit_logs;
create policy "Group members read shared logs" on public.habit_logs
  for select to authenticated
  using (exists (
    select 1 from public.habits h
    where h.id = habit_id and h.shared and h.deleted_at is null and public.shares_group_with(h.user_id)
  ));

-- Cheers
drop policy if exists "Read cheers in your groups" on public.cheers;
create policy "Read cheers in your groups" on public.cheers
  for select to authenticated
  using (from_user = (select auth.uid()) or to_user = (select auth.uid()) or public.shares_group_with(to_user));
drop policy if exists "Cheer a friend's shared habit" on public.cheers;
create policy "Cheer a friend's shared habit" on public.cheers
  for insert to authenticated
  with check (
    from_user = (select auth.uid())
    and to_user <> (select auth.uid())
    and exists (
      select 1 from public.habits h
      where h.id = habit_id and h.user_id = to_user and h.shared and h.deleted_at is null
        and public.shares_group_with(to_user)
    )
  );
drop policy if exists "Remove your own cheer" on public.cheers;
create policy "Remove your own cheer" on public.cheers
  for delete to authenticated using (from_user = (select auth.uid()));

-- Fix for databases created with the first version of this file (emoji were compared as text)
alter table public.cheers drop constraint if exists cheers_emoji_check;
alter table public.cheers add constraint cheers_emoji_check check (emoji in ('clap', 'fire', 'muscle', 'heart'));
