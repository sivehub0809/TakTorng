-- =============================================================================
-- TakTorng — feed phase A: profiles additions, posts / likes / comments, RLS,
-- get_feed() RPC, storage buckets for images, and Realtime publication.
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
--
-- Deleting a post's image: Supabase Storage files are deleted through the
-- Storage API, not by deleting storage.objects rows directly (a SQL delete
-- leaves the underlying file orphaned). The app does the two-step delete as
-- the signed-in user: delete the post row, then call
-- storage.from('post-images').remove([image_path]). The post row goes first so
-- a failed Storage call can only leave an unreferenced file in the caller's
-- own <uid>/ folder, never a post pointing at a missing image. The storage
-- delete policy below only allows paths inside the caller's own <uid>/ folder.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Profiles: avatar_url, bio, and self-service editing of public fields
-- -----------------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists bio text;

alter table public.profiles drop constraint if exists profiles_bio_length;
alter table public.profiles
  add constraint profiles_bio_length
  check (bio is null or char_length(bio) <= 160);

-- Users may edit only their own display name, bio and avatar URL. id, username
-- and created_at stay immutable and profiles are still created by the trigger.
grant update (display_name, bio, avatar_url) on table public.profiles to authenticated;

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '',
  image_path text,
  created_at timestamptz not null default now(),

  constraint posts_body_length
    check (char_length(body) <= 2000),
  constraint posts_body_or_image
    check (char_length(btrim(body)) > 0 or image_path is not null),
  constraint posts_image_path_format
    check (
      image_path is null or (
        char_length(image_path) <= 200
        and split_part(image_path, '/', 1) = author_id::text
        and image_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*$'
      )
    )
);

comment on table public.posts is
  'Feed posts. body 0-2000 chars; body or image_path required; image_path is a path inside the post-images bucket under the author''s <uid>/ folder.';

create table if not exists public.likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),

  primary key (post_id, user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),

  constraint comments_body_length
    check (body = btrim(body) and char_length(body) between 1 and 500)
);

-- -----------------------------------------------------------------------------
-- 3. Indexes
-- -----------------------------------------------------------------------------
create index if not exists posts_created_at_idx
  on public.posts (created_at desc, id desc);
create index if not exists posts_author_created_at_idx
  on public.posts (author_id, created_at desc, id desc);
create index if not exists comments_post_created_at_idx
  on public.comments (post_id, created_at, id);
create index if not exists likes_user_id_idx
  on public.likes (user_id);

-- -----------------------------------------------------------------------------
-- 4. Row Level Security and grants
--    - signed-in users can read everything
--    - writes only as themselves; delete only their own rows
--    - no update access on posts, likes or comments
-- -----------------------------------------------------------------------------
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;

revoke all on table public.posts from public, anon, authenticated;
revoke all on table public.likes from public, anon, authenticated;
revoke all on table public.comments from public, anon, authenticated;

grant select, insert, delete on table public.posts to authenticated;
grant select, insert, delete on table public.likes to authenticated;
grant select, insert, delete on table public.comments to authenticated;

-- posts
drop policy if exists "Authenticated users can read posts" on public.posts;
create policy "Authenticated users can read posts"
  on public.posts
  for select
  to authenticated
  using (true);

drop policy if exists "Users can create their own posts" on public.posts;
create policy "Users can create their own posts"
  on public.posts
  for insert
  to authenticated
  with check (author_id = (select auth.uid()));

drop policy if exists "Users can delete their own posts" on public.posts;
create policy "Users can delete their own posts"
  on public.posts
  for delete
  to authenticated
  using (author_id = (select auth.uid()));

-- likes (one row per user per post comes from the primary key)
drop policy if exists "Authenticated users can read likes" on public.likes;
create policy "Authenticated users can read likes"
  on public.likes
  for select
  to authenticated
  using (true);

drop policy if exists "Users can like as themselves" on public.likes;
create policy "Users can like as themselves"
  on public.likes
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can unlike their own likes" on public.likes;
create policy "Users can unlike their own likes"
  on public.likes
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- comments
drop policy if exists "Authenticated users can read comments" on public.comments;
create policy "Authenticated users can read comments"
  on public.comments
  for select
  to authenticated
  using (true);

drop policy if exists "Users can comment as themselves" on public.comments;
create policy "Users can comment as themselves"
  on public.comments
  for insert
  to authenticated
  with check (author_id = (select auth.uid()));

drop policy if exists "Users can delete their own comments" on public.comments;
create policy "Users can delete their own comments"
  on public.comments
  for delete
  to authenticated
  using (author_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 5. get_feed(limit, before_created_at)
--    Security invoker: RLS on posts / profiles / likes / comments applies.
--    Newest first, keyset cursor on created_at, max 30 rows.
-- -----------------------------------------------------------------------------
create or replace function public.get_feed(
  p_limit integer default 20,
  p_before_created_at timestamptz default null
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  image_path text,
  created_at timestamptz,
  username text,
  display_name text,
  avatar_url text,
  like_count bigint,
  comment_count bigint,
  liked_by_me boolean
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
    p.image_path,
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
    ) as liked_by_me
  from public.posts p
  join public.profiles pr on pr.id = p.author_id
  where p_before_created_at is null
     or p.created_at < p_before_created_at
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.get_feed(integer, timestamptz) is
  'Newest-first feed page (max 30) with author info, like/comment counts and liked_by_me. Security invoker; authenticated only.';

revoke all on function public.get_feed(integer, timestamptz) from public, anon;
grant execute on function public.get_feed(integer, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Storage buckets: post-images (5 MB) and avatars (2 MB)
--    Public read so feed/avatar URLs work with plain <img>; writes are limited
--    to the caller's own <uid>/ folder, with no update/overwrite policy.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('post-images', 'post-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Authenticated users can read feed images" on storage.objects;
create policy "Authenticated users can read feed images"
  on storage.objects
  for select
  to authenticated
  using (bucket_id in ('post-images', 'avatars'));

drop policy if exists "Users can upload into their own storage folder" on storage.objects;
create policy "Users can upload into their own storage folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id in ('post-images', 'avatars')
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

drop policy if exists "Users can delete their own storage files" on storage.objects;
create policy "Users can delete their own storage files"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id in ('post-images', 'avatars')
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

-- -----------------------------------------------------------------------------
-- 7. Realtime: publish posts, likes and comments
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'posts'
    ) then
      execute 'alter publication supabase_realtime add table public.posts';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'likes'
    ) then
      execute 'alter publication supabase_realtime add table public.likes';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'comments'
    ) then
      execute 'alter publication supabase_realtime add table public.comments';
    end if;
  end if;
end
$$;
