-- =============================================================================
-- TakTorng — auth migration (profiles, RLS, signup trigger, username check)
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. profiles
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  display_name text not null,
  created_at timestamptz not null default now(),

  constraint profiles_username_key unique (username),
  constraint profiles_username_format
    check (username = lower(username) and username ~ '^[a-z0-9_]{3,20}$'),
  constraint profiles_display_name_format
    check (
      display_name = btrim(display_name)
      and char_length(display_name) between 1 and 50
    )
);

comment on table public.profiles is
  'One public profile per auth user. Created automatically by the on_auth_user_created trigger.';

-- -----------------------------------------------------------------------------
-- 2. Row level security
--    - any signed-in user can read every profile
--    - a user can insert / update only their own row
--    - the anon role has no direct table access; username availability is
--      answered by public.is_username_available() below.
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;

revoke all on table public.profiles from public;
revoke all on table public.profiles from anon;
grant select, insert, update on table public.profiles to authenticated;

drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles"
  on public.profiles
  for select
  to authenticated
  using (true);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- -----------------------------------------------------------------------------
-- 3. Profile creation on signup
--
--    The signUp() server action passes { username, display_name } in the
--    user metadata. This trigger copies them into public.profiles in the same
--    transaction that creates the auth user, so a profile can never be
--    orphaned — even when email confirmation is required and the new user has
--    no session yet (in which case RLS would block a client-side insert).
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
  v_display_name text;
begin
  v_username := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_display_name := btrim(regexp_replace(coalesce(new.raw_user_meta_data ->> 'display_name', ''), '\s+', ' ', 'g'));

  if v_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Invalid username' using errcode = '23514';
  end if;

  if char_length(v_display_name) < 1 or char_length(v_display_name) > 50 then
    raise exception 'Invalid display name' using errcode = '23514';
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, v_username, v_display_name);

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Creates the profile row for a new auth user from raw_user_meta_data (username, display_name).';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Trigger functions do not need EXECUTE for the roles that fire the trigger.
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Username availability check
--
--    Reads public.profiles with definer rights so the signup screen (no
--    session yet) can check names without exposing profile rows to anon.
--    Returns true only for a well-formed username that is not taken.
-- -----------------------------------------------------------------------------
create or replace function public.is_username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when candidate is null or candidate !~ '^[a-z0-9_]{3,20}$' then false
    else not exists (
      select 1
      from public.profiles as p
      where p.username = candidate
    )
  end;
$$;

comment on function public.is_username_available(text) is
  'Returns true when candidate is a valid, unused username in public.profiles. Callable during signup (anon + authenticated).';

revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;
