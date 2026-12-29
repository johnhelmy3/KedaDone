-- Signal Board backend schema (Supabase / Postgres).
-- Run once in Supabase -> SQL Editor. Safe to re-run.
-- Applied to project KedaDone (gicanmspibqgplrasyvq) on 2026-12-29 as migrations 01-07.
-- Rollback: see the "drop" block at the bottom (commented out).

-- 1. profiles: one row per account -------------------------------------------
create table if not exists public.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  lang         text not null default 'en' check (lang in ('en','ar')),
  created_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 2. boards: each user's whole board as JSON ----------------------------------
-- `version` goes up by one on every save so two devices can't silently
-- overwrite each other (the app sends the version it loaded).
create table if not exists public.boards (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null,
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.boards enable row level security;

drop policy if exists "boards_select_own" on public.boards;
create policy "boards_select_own" on public.boards
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "boards_insert_own" on public.boards;
create policy "boards_insert_own" on public.boards
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "boards_update_own" on public.boards;
create policy "boards_update_own" on public.boards
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 3. subscriptions: who is on the paid plan -----------------------------------
-- Written only by the server (service role) after a purchase is verified.
-- Users can read their own row; they cannot change it.
create table if not exists public.subscriptions (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  plan           text not null default 'free' check (plan in ('free','paid')),
  status         text not null default 'active',
  purchase_token text,
  expires_at     timestamptz,
  updated_at     timestamptz not null default now()
);
alter table public.subscriptions enable row level security;

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);

-- 4. ai_usage: assistant messages per user per day (UTC) ----------------------
-- Written only by the server. Users can read their own counts.
create table if not exists public.ai_usage (
  user_id  uuid not null references auth.users (id) on delete cascade,
  day      date not null default (now() at time zone 'utc')::date,
  messages integer not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;

drop policy if exists "ai_usage_select_own" on public.ai_usage;
create policy "ai_usage_select_own" on public.ai_usage
  for select to authenticated using ((select auth.uid()) = user_id);

-- 5. consume_ai_message: count one assistant message, atomically --------------
-- Called by the server function before it calls the AI provider.
-- Returns true and adds 1 if the user is under p_limit today; otherwise false.
-- The limit itself is decided by the server (free allowance vs paid plan).
create or replace function public.consume_ai_message(p_user uuid, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day   date := (now() at time zone 'utc')::date;
  v_count integer;
begin
  insert into public.ai_usage (user_id, day, messages)
  values (p_user, v_day, 0)
  on conflict (user_id, day) do nothing;

  update public.ai_usage
     set messages = messages + 1
   where user_id = p_user and day = v_day and messages < p_limit
  returning messages into v_count;

  return v_count is not null;
end;
$$;
revoke all on function public.consume_ai_message(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_message(uuid, integer) to service_role;

-- 6. Explicit API access -----------------------------------------------------
-- The project is created with "Grant API access to new tables automatically"
-- OFF, so nothing is reachable from the app unless granted here.
-- Row level security above still limits every user to their own rows.
grant usage on schema public to authenticated, service_role;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.boards   to authenticated;
grant select on public.subscriptions to authenticated;
grant select on public.ai_usage      to authenticated;
grant all on public.profiles, public.boards, public.subscriptions, public.ai_usage to service_role;

-- 7. Remove privileges Supabase grants by default that the app never needs ----
revoke truncate, references, trigger on public.profiles, public.boards, public.subscriptions, public.ai_usage from anon, authenticated;
revoke all on public.profiles, public.boards, public.subscriptions, public.ai_usage from anon;

-- Rollback (removes ALL user data in these tables; back up first):
-- drop function if exists public.consume_ai_message(uuid, integer);
-- drop table if exists public.ai_usage, public.subscriptions, public.boards, public.profiles;
