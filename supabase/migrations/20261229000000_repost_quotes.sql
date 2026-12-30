-- =============================================================================
-- TakTorng - Repost descriptions/quotes and profile Reposts tab
--
-- Apply manually in the Supabase SQL editor (or `supabase db push`) BEFORE
-- deploying code that writes repost bodies or calls get_user_reposts().
-- Adds:
--   - public.reposts.body (optional quote/description, 0..500 characters)
--   - update policy so users can edit their own repost description
--   - get_user_reposts(...) RPC for a profile's newest-first reposts
-- =============================================================================

-- 1. Optional quote/description text on each repost.
alter table public.reposts
  add column if not exists body text not null default '';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'reposts_body_length'
      and conrelid = 'public.reposts'::regclass
  ) then
    alter table public.reposts
      add constraint reposts_body_length check (char_length(body) <= 500);
  end if;
end
$$;

comment on table public.reposts is
  'Post reposts (one per user per post) with an optional quote/description body (max 500 chars). Readable by authenticated users; insert/update/delete only as the reposting user.';

-- 2. Users can update the description on their own repost rows.
--    Table reads/inserts/deletes keep the existing RLS policies; update is
--    limited to the body column and further restricted to the user's own row.
revoke all on table public.reposts from public, anon, authenticated;
grant select, insert, delete on table public.reposts to authenticated;
grant update (body) on table public.reposts to authenticated;

drop policy if exists "Users can edit their own repost descriptions" on public.reposts;
create policy "Users can edit their own repost descriptions"
  on public.reposts
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 3. Profile Reposts tab: a profile owner's reposts, newest repost first,
--    with the original post, its author, media and engagement state.
drop function if exists public.get_user_reposts(uuid, integer, timestamptz, uuid);

create or replace function public.get_user_reposts(
  p_user_id uuid,
  p_limit integer default 20,
  p_before_reposted_at timestamptz default null,
  p_before_post_id uuid default null
)
returns table (
  post_id uuid,
  repost_body text,
  reposted_at timestamptz,
  author_id uuid,
  body text,
  created_at timestamptz,
  username text,
  display_name text,
  avatar_url text,
  like_count bigint,
  comment_count bigint,
  liked_by_me boolean,
  repost_count bigint,
  reposted_by_me boolean,
  media jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    r.post_id,
    r.body as repost_body,
    r.created_at as reposted_at,
    p.author_id,
    p.body,
    p.created_at,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    (select count(*) from public.likes l where l.post_id = p.id) as like_count,
    (select count(*) from public.comments c where c.post_id = p.id) as comment_count,
    exists (
      select 1
      from public.likes l
      where l.post_id = p.id
        and l.user_id = (select auth.uid())
    ) as liked_by_me,
    (select count(*) from public.reposts r2 where r2.post_id = p.id) as repost_count,
    exists (
      select 1
      from public.reposts r2
      where r2.post_id = p.id
        and r2.user_id = (select auth.uid())
    ) as reposted_by_me,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'kind', m.kind,
          'path', m.storage_path,
          'position', m.position
        )
        order by m.position
      )
      from public.post_media m
      where m.post_id = p.id
    ), '[]'::jsonb) as media
  from public.reposts r
  join public.posts p on p.id = r.post_id
  join public.profiles pr on pr.id = p.author_id
  where r.user_id = p_user_id
    and (
      p_before_reposted_at is null
      or r.created_at < p_before_reposted_at
      or (
        r.created_at = p_before_reposted_at
        and (p_before_post_id is null or r.post_id < p_before_post_id)
      )
    )
  order by r.created_at desc, r.post_id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.get_user_reposts(uuid, integer, timestamptz, uuid) is
  'Newest-first profile reposts (max 30 per page) with the optional quote text and original post author/media/counts. Cursor is (reposted_at, post_id). Security invoker; authenticated only.';

revoke all on function public.get_user_reposts(uuid, integer, timestamptz, uuid) from public, anon;
grant execute on function public.get_user_reposts(uuid, integer, timestamptz, uuid) to authenticated;

-- Make the updated table/functions visible to PostgREST right away.
notify pgrst, 'reload schema';
