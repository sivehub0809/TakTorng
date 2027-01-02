-- =============================================================================
-- TakTorng - User presence / last seen
--
-- Apply by pasting this whole file into the Supabase SQL Editor (project
-- hjfophaneotndhcubuag) and running it once. It is safe to re-run: the table
-- uses IF NOT EXISTS, policies/triggers are replaced in place, and the
-- Realtime publication check is idempotent.
--
-- Adds:
--   - public.user_presence: one row per profile with last_seen_at, updated
--     only by the signed-in user through touch_user_presence().
--   - Authenticated users can read presence (profiles are already visible to
--     every signed-in user). Direct writes are revoked; clients call the RPC.
--   - The table is added to the supabase_realtime publication so clients get
--     live last_seen_at updates via postgres_changes.
--   - Online = last_seen_at within the last 65 seconds; the client heartbeats
--     every 20-25 seconds while the tab is visible.
-- =============================================================================

create table if not exists public.user_presence (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  last_seen_at timestamptz not null default now()
);

comment on table public.user_presence is
  'Last-seen timestamp per user. Written only by touch_user_presence() as the authenticated caller; readable by signed-in users for online/last-seen status.';

alter table public.user_presence enable row level security;

revoke all on table public.user_presence from public;
revoke all on table public.user_presence from anon;
revoke all on table public.user_presence from authenticated;
grant select on table public.user_presence to authenticated;

drop policy if exists "Authenticated users can read presence" on public.user_presence;
create policy "Authenticated users can read presence"
  on public.user_presence
  for select
  to authenticated
  using (true);

-- Upsert the caller's last-seen timestamp. Security definer so the table needs
-- no insert/update grants, and the user id always comes from auth.uid().
create or replace function public.touch_user_presence()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz := now();
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  insert into public.user_presence (user_id, last_seen_at)
  values (v_me, v_now)
  on conflict (user_id) do update
    set last_seen_at = greatest(public.user_presence.last_seen_at, excluded.last_seen_at);

  return v_now;
end;
$$;

comment on function public.touch_user_presence() is
  'Updates the caller''s presence heartbeat and returns the server timestamp. Authenticated only.';

revoke all on function public.touch_user_presence() from public, anon;
grant execute on function public.touch_user_presence() to authenticated;

-- Add to the Realtime publication once (safe to re-run).
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_presence'
  ) then
    alter publication supabase_realtime add table public.user_presence;
  end if;
end;
$$;

notify pgrst, 'reload schema';
