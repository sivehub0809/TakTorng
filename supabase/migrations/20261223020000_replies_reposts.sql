-- =============================================================================
-- TakTorng — Phase F: comment replies, reposts and post deep links
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
--
-- Adds:
--   - comments.parent_id (one-level replies on the same post, cascade delete)
--   - public.reposts (user_id, post_id) with RLS (own rows only, like likes)
--   - get_feed(...) + repost_count / reposted_by_me
--   - search_posts(...) + repost_count / reposted_by_me
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Comment replies
--    A reply points at a top-level comment on the same post. Replies are one
--    level deep and are removed when their parent comment is deleted.
-- -----------------------------------------------------------------------------
alter table public.comments
  add column if not exists parent_id uuid references public.comments (id) on delete cascade;

create index if not exists comments_parent_id_idx
  on public.comments (parent_id, created_at, id);

create or replace function public.comments_validate_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_id uuid;
  v_parent_id uuid;
begin
  if new.parent_id is null then
    return new;
  end if;

  select c.post_id, c.parent_id
    into v_post_id, v_parent_id
  from public.comments c
  where c.id = new.parent_id;

  if not found then
    raise exception 'Parent comment does not exist' using errcode = '23503';
  end if;

  if v_post_id <> new.post_id then
    raise exception 'Reply must belong to the same post as its parent' using errcode = '23514';
  end if;

  if v_parent_id is not null then
    raise exception 'Replies can only be one level deep' using errcode = '23514';
  end if;

  return new;
end;
$$;

comment on function public.comments_validate_parent() is
  'Trigger function: keeps replies one level deep and on the same post as their parent comment.';

revoke all on function public.comments_validate_parent() from public, anon, authenticated;

drop trigger if exists comments_validate_parent on public.comments;
create trigger comments_validate_parent
  before insert or update of parent_id, post_id on public.comments
  for each row execute function public.comments_validate_parent();

-- -----------------------------------------------------------------------------
-- 2. Reposts table
--    One repost per user per post. Readable by authenticated users, inserted
--    and deleted only by the reposting user, never updated.
-- -----------------------------------------------------------------------------
create table if not exists public.reposts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),

  primary key (user_id, post_id)
);

comment on table public.reposts is
  'Post reposts (one per user per post). Readable by authenticated users; insert/delete only as the reposting user; no updates.';

create index if not exists reposts_post_id_idx
  on public.reposts (post_id);

create index if not exists reposts_user_created_idx
  on public.reposts (user_id, created_at desc);

alter table public.reposts enable row level security;

revoke all on table public.reposts from public, anon, authenticated;
grant select, insert, delete on table public.reposts to authenticated;

drop policy if exists "Authenticated users can read reposts" on public.reposts;
create policy "Authenticated users can read reposts"
  on public.reposts
  for select
  to authenticated
  using (true);

drop policy if exists "Users can repost as themselves" on public.reposts;
create policy "Users can repost as themselves"
  on public.reposts
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can undo their own reposts" on public.reposts;
create policy "Users can undo their own reposts"
  on public.reposts
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 3. get_feed(limit, before_created_at, following_only)
--    Return shape gains repost_count and reposted_by_me.
-- -----------------------------------------------------------------------------
drop function if exists public.get_feed(integer, timestamptz, boolean);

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
    (select count(*) from public.reposts r where r.post_id = p.id) as repost_count,
    exists (
      select 1
      from public.reposts r
      where r.post_id = p.id
        and r.user_id = (select auth.uid())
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
  'Newest-first feed page (max 30) with author info, like/comment/repost counts, liked_by_me, reposted_by_me and ordered media. p_following_only limits to followed authors + self. Security invoker; authenticated only.';

revoke all on function public.get_feed(integer, timestamptz, boolean) from public, anon;
grant execute on function public.get_feed(integer, timestamptz, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. search_posts(query, limit, before_created_at)
--    Same shape as get_feed(), now with repost_count and reposted_by_me.
-- -----------------------------------------------------------------------------
drop function if exists public.search_posts(text, integer, timestamptz);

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
  repost_count bigint,
  reposted_by_me boolean,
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
    (select count(*) from public.reposts r where r.post_id = p.id) as repost_count,
    exists (
      select 1
      from public.reposts r
      where r.post_id = p.id
        and r.user_id = (select auth.uid())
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
  'Newest-first post search over body and author username/display name (wildcards escaped), max 30 per page, same shape as get_feed including repost counts. Security invoker; authenticated only.';

revoke all on function public.search_posts(text, integer, timestamptz) from public, anon;
grant execute on function public.search_posts(text, integer, timestamptz) to authenticated;

-- Make the new/updated RPCs visible to PostgREST right away.
notify pgrst, 'reload schema';
