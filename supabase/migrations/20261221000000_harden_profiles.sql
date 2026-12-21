-- =============================================================================
-- TakTorng — security hardening for public.profiles
--
-- Profiles are created only by the on_auth_user_created trigger (security
-- definer) and read by signed-in users. No client role may insert, update,
-- delete or truncate profile rows, and future tables do not inherit Supabase's
-- default ALL grants for anon / authenticated.
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
-- =============================================================================

revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;

drop policy if exists "Users can insert their own profile" on public.profiles;
drop policy if exists "Users can update their own profile" on public.profiles;

-- Keep the read policy explicit and intact.
drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles"
  on public.profiles
  for select
  to authenticated
  using (true);

-- Future objects in public must be granted explicitly (defense in depth).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- The helper created by Supabase for RLS auto-enablement is not a public API.
do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable' and p.pronargs = 0
  ) then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end
$$;
