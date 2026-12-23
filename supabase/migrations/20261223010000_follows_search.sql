-- =============================================================================
-- TakTorng — Phase E: follows, following feed and search
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
--
-- Adds:
--   - public.follows (follower_id -> following_id, no self-follows)
--   - get_feed(..., p_following_only) for the Following feed
--   - get_profile_stats(user_id) for follower/following counts + follow state
--   - search_people(query, limit) for people search and suggestions
--   - search_posts(query, limit, before_created_at) for post search
--
-- Follows are readable by every signed-in user; inserts/deletes are limited to
-- rows where follower_id = auth.uid(). There is no update access (follow rows
-- are immutable; unfollow deletes the row).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. follows table
-- -----------------------------------------------------------------------------
create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),

  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);

comment on table public.follows is
  'Directed follow graph: follower_id follows following_id. Rows are readable by authenticated users, inserted/deleted only by the follower, and never updated.';

-- -----------------------------------------------------------------------------
-- 2. Indexes
--    - PK covers (follower_id, following_id)
--    - followers of X ordered by newest follow first
--    - following of X ordered by newest follow first
-- -----------------------------------------------------------------------------
create index if not exists follows_follower_created_idx
  on public.follows (follower_id, created_at desc);

create index if not exists follows_following_created_idx
  on public.follows (following_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 3. Row Level Security and grants
-- -----------------------------------------------------------------------------
alter table public.follows enable row level security;

revoke all on table public.follows from public, anon, authenticated;
grant select, insert, delete on table public.follows to authenticated;

drop policy if exists "Authenticated users can read follows" on public.follows;
create policy "Authenticated users can read follows"
  on public.follows
  for select
  to authenticated
  using (true);

drop policy if exists "Users can follow as themselves" on public.follows;
create policy "Users can follow as themselves"
  on public.follows
  for insert
  to authenticated
  with check (follower_id = (select auth.uid()));

drop policy if exists "Users can unfollow their own follows" on public.follows;
create policy "Users can unfollow their own follows"
  on public.follows
  for delete
  to authenticated
  using (follower_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 4. get_feed(limit, before_created_at, following_only)
--    Return shape unchanged; p_following_only = true limits the feed to posts
--    from people the caller follows plus the caller's own posts.
-- -----------------------------------------------------------------------------
drop function if exists public.get_feed(integer, timestamptz);

create or replace function public.get_feed(
  p_limit integer default 20,
  p_before_created_at timestamptz default null,
  p_following_only boolean default false
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  created_at timestamptz,
  username text,
  display_name text,
  avatar_url text,
  like_count bigint,
  comment_count bigint,
  liked_by_me boolean,
  media jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p.id,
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
  from public.posts p
  join public.profiles pr on pr.id = p.author_id
  where (p_before_created_at is null or p.created_at < p_before_created_at)
    and (
      not coalesce(p_following_only, false)
      or p.author_id = (select auth.uid())
      or exists (
        select 1
        from public.follows f
        where f.follower_id = (select auth.uid())
          and f.following_id = p.author_id
      )
    )
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.get_feed(integer, timestamptz, boolean) is
  'Newest-first feed page (max 30) with author info, like/comment counts, liked_by_me and ordered media. p_following_only limits to followed authors + self. Security invoker; authenticated only.';

revoke all on function public.get_feed(integer, timestamptz, boolean) from public, anon;
grant execute on function public.get_feed(integer, timestamptz, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. get_profile_stats(user_id)
--    Counts and follow state for a profile relative to the caller.
-- -----------------------------------------------------------------------------
create or replace function public.get_profile_stats(p_user_id uuid)
returns table (
  follower_count bigint,
  following_count bigint,
  is_following boolean,
  follows_me boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    (select count(*) from public.follows f where f.following_id = p_user_id),
    (select count(*) from public.follows f where f.follower_id = p_user_id),
    exists (
      select 1
      from public.follows f
      where f.follower_id = (select auth.uid())
        and f.following_id = p_user_id
    ),
    exists (
      select 1
      from public.follows f
      where f.follower_id = p_user_id
        and f.following_id = (select auth.uid())
    )
  where p_user_id is not null;
$$;

comment on function public.get_profile_stats(uuid) is
  'Follower/following counts plus whether the caller follows this profile and whether it follows the caller. Security invoker; authenticated only.';

revoke all on function public.get_profile_stats(uuid) from public, anon;
grant execute on function public.get_profile_stats(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. search_people(query, limit)
--    Empty query returns suggested people (excluding the caller) ordered by
--    follower count. Non-empty matches username or display name (case
--    insensitive, LIKE wildcards escaped), exact/prefix matches first.
-- -----------------------------------------------------------------------------
create or replace function public.search_people(
  p_query text default '',
  p_limit integer default 20
)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  bio text,
  follower_count bigint,
  is_following boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select btrim(coalesce(p_query, '')) as q
  ),
  escaped as (
    select
      q,
      replace(replace(replace(q, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') as pat
    from params
  )
  select
    pr.id,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    pr.bio,
    (select count(*) from public.follows f where f.following_id = pr.id) as follower_count,
    exists (
      select 1
      from public.follows f
      where f.follower_id = (select auth.uid())
        and f.following_id = pr.id
    ) as is_following
  from public.profiles pr
  cross join escaped e
  where (select auth.uid()) is not null
    and pr.id <> (select auth.uid())
    and (
      e.q = ''
      or coalesce(pr.username, '') ilike '%' || e.pat || '%' escape E'\\'
      or coalesce(pr.display_name, '') ilike '%' || e.pat || '%' escape E'\\'
    )
  order by
    case
      when e.q <> '' and lower(coalesce(pr.username, '')) = lower(e.q) then 0
      when e.q <> '' and coalesce(pr.username, '') ilike e.pat || '%' escape E'\\' then 1
      when e.q <> '' and coalesce(pr.display_name, '') ilike e.pat || '%' escape E'\\' then 2
      else 3
    end,
    (select count(*) from public.follows f where f.following_id = pr.id) desc,
    pr.created_at desc,
    pr.id asc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

comment on function public.search_people(text, integer) is
  'People search by username/display name (wildcards escaped); empty query returns suggested profiles excluding the caller. Includes follower count and is_following. Security invoker; authenticated only.';

revoke all on function public.search_people(text, integer) from public, anon;
grant execute on function public.search_people(text, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. search_posts(query, limit, before_created_at)
--    Newest-first search over post body, author username and display name.
--    Empty query returns no rows. Same shape as get_feed().
-- -----------------------------------------------------------------------------
create or replace function public.search_posts(
  p_query text,
  p_limit integer default 20,
  p_before_created_at timestamptz default null
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  created_at timestamptz,
  username text,
  display_name text,
  avatar_url text,
  like_count bigint,
  comment_count bigint,
  liked_by_me boolean,
  media jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select btrim(coalesce(p_query, '')) as q
  ),
  escaped as (
    select
      q,
      replace(replace(replace(q, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') as pat
    from params
  )
  select
    p.id,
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
  from public.posts p
  join public.profiles pr on pr.id = p.author_id
  cross join escaped e
  where (select auth.uid()) is not null
    and e.q <> ''
    and (p_before_created_at is null or p.created_at < p_before_created_at)
    and (
      coalesce(p.body, '') ilike '%' || e.pat || '%' escape E'\\'
      or coalesce(pr.username, '') ilike '%' || e.pat || '%' escape E'\\'
      or coalesce(pr.display_name, '') ilike '%' || e.pat || '%' escape E'\\'
    )
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.search_posts(text, integer, timestamptz) is
  'Newest-first post search over body and author username/display name (wildcards escaped), max 30 per page, same shape as get_feed. Security invoker; authenticated only.';

revoke all on function public.search_posts(text, integer, timestamptz) from public, anon;
grant execute on function public.search_posts(text, integer, timestamptz) to authenticated;

-- Make the new/updated RPCs visible to PostgREST right away.
notify pgrst, 'reload schema';
