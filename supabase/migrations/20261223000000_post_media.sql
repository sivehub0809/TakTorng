-- =============================================================================
-- TakTorng — Phase D: multi-photo and video posts
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
--
-- Posts can now carry up to 5 images OR one video. Media lives in the new
-- public.post_media table (one row per attachment, ordered by position), with
-- files in the existing post-images bucket (images, 5 MB) or the new
-- post-videos bucket (videos, 25 MB).
--
-- Posts are created only through public.create_post(body, media), a security
-- definer RPC that validates ownership, media count/kinds and storage paths
-- before inserting the post and its media rows in one transaction. Direct
-- INSERT on public.posts / public.post_media is revoked, so a client can never
-- create an empty post or point at someone else's files.
--
-- Existing posts keep their posts.image_path value for reference; the
-- migration backfills every image_path into post_media so all reads go
-- through post_media from now on. Storage files are still deleted through the
-- Storage API by the app after the post row is deleted (never by deleting
-- storage.objects rows in SQL).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. post_media table
-- -----------------------------------------------------------------------------
create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  storage_path text not null,
  position smallint not null,
  created_at timestamptz not null default now(),

  constraint post_media_kind
    check (kind in ('image', 'video')),
  constraint post_media_position
    check (position between 0 and 4),
  constraint post_media_post_position_key
    unique (post_id, position),
  constraint post_media_storage_path_key
    unique (storage_path),
  constraint post_media_storage_path_format
    check (
      char_length(storage_path) <= 200
      and split_part(storage_path, '/', 1) = author_id::text
      and storage_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*$'
    )
);

comment on table public.post_media is
  'Ordered post attachments: up to 5 images, or a single video. storage_path is a path inside post-images (images) or post-videos (videos) under the author''s <uid>/ folder. Created only by public.create_post().';

-- Backfill the single legacy image_path of every existing post.
insert into public.post_media (post_id, author_id, kind, storage_path, position)
select p.id, p.author_id, 'image', p.image_path, 0
from public.posts p
where p.image_path is not null
on conflict do nothing;

-- A post with media may have an empty body now, so the old "body or
-- image_path" constraint no longer applies; create_post() enforces
-- "body or media" instead. image_path stays as a legacy column for old rows.
alter table public.posts drop constraint if exists posts_body_or_image;

comment on column public.posts.image_path is
  'Legacy single-image path from before phase D; backfilled into post_media. New posts leave this null.';

-- -----------------------------------------------------------------------------
-- 2. Indexes
-- -----------------------------------------------------------------------------
create index if not exists post_media_author_id_idx
  on public.post_media (author_id);

-- -----------------------------------------------------------------------------
-- 3. Row Level Security and grants
--    - signed-in users can read all media rows
--    - rows are created only by create_post() and removed by the post cascade
-- -----------------------------------------------------------------------------
alter table public.post_media enable row level security;

revoke all on table public.post_media from public, anon, authenticated;
grant select on table public.post_media to authenticated;

drop policy if exists "Authenticated users can read post media" on public.post_media;
create policy "Authenticated users can read post media"
  on public.post_media
  for select
  to authenticated
  using (true);

-- Posts are no longer inserted directly; create_post() is the only way in.
revoke insert on table public.posts from authenticated;
drop policy if exists "Users can create their own posts" on public.posts;

-- -----------------------------------------------------------------------------
-- 4. create_post(body, media)
--    Security definer so it can insert into posts / post_media after
--    validating everything itself:
--      - caller must be signed in (author_id = auth.uid())
--      - body is trimmed and capped at 2000 chars
--      - body or at least one media item is required
--      - at most 5 media items; a video must be the only item
--      - each path must live under the caller's own <uid>/ folder
--    Returns the created post with its media array (ordered by position).
-- -----------------------------------------------------------------------------
create or replace function public.create_post(
  p_body text,
  p_media jsonb default '[]'::jsonb
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  created_at timestamptz,
  media jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_media jsonb := coalesce(p_media, '[]'::jsonb);
  v_count integer;
  v_video_count integer := 0;
  v_item jsonb;
  v_kind text;
  v_path text;
  v_post_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'media must be an array' using errcode = '22023';
  end if;

  if char_length(v_body) > 2000 then
    raise exception 'body too long' using errcode = '22001';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 5 then
    raise exception 'too many media items' using errcode = '22023';
  end if;

  if v_count = 0 and v_body = '' then
    raise exception 'post is empty' using errcode = '22023';
  end if;

  for v_item in select elem from jsonb_array_elements(v_media) as elem loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'invalid media item' using errcode = '22023';
    end if;

    v_kind := v_item ->> 'kind';
    v_path := v_item ->> 'path';

    if v_kind is null or v_kind not in ('image', 'video') then
      raise exception 'invalid media kind' using errcode = '22023';
    end if;

    if v_path is null
       or char_length(v_path) > 200
       or split_part(v_path, '/', 1) <> v_uid::text
       or v_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*$' then
      raise exception 'invalid media path' using errcode = '22023';
    end if;

    if v_kind = 'video' then
      v_video_count := v_video_count + 1;
    end if;
  end loop;

  if v_video_count > 0 and v_count > 1 then
    raise exception 'video must be the only media item' using errcode = '22023';
  end if;

  insert into public.posts (author_id, body)
  values (v_uid, v_body)
  returning posts.id into v_post_id;

  if v_count > 0 then
    insert into public.post_media (post_id, author_id, kind, storage_path, position)
    select
      v_post_id,
      v_uid,
      t.item ->> 'kind',
      t.item ->> 'path',
      (t.ord - 1)::smallint
    from jsonb_array_elements(v_media) with ordinality as t(item, ord);
  end if;

  return query
    select
      p.id,
      p.author_id,
      p.body,
      p.created_at,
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
    where p.id = v_post_id;
end;
$$;

comment on function public.create_post(text, jsonb) is
  'Atomically creates a post owned by auth.uid() with 0-5 media items (images, or one video) whose paths live in the caller''s own folder. Direct INSERT on posts/post_media is revoked.';

revoke all on function public.create_post(text, jsonb) from public, anon;
grant execute on function public.create_post(text, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. get_feed(limit, before_created_at) — now returns the media array
--    Return type changed, so the function has to be dropped and recreated.
-- -----------------------------------------------------------------------------
drop function if exists public.get_feed(integer, timestamptz);

create function public.get_feed(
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
  where p_before_created_at is null
     or p.created_at < p_before_created_at
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.get_feed(integer, timestamptz) is
  'Newest-first feed page (max 30) with author info, like/comment counts, liked_by_me and the ordered media array. Security invoker; authenticated only.';

revoke all on function public.get_feed(integer, timestamptz) from public, anon;
grant execute on function public.get_feed(integer, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Storage: new post-videos bucket (25 MB, MP4 / WebM) and policies that
--    cover all three public buckets.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('post-videos', 'post-videos', true, 26214400, array['video/mp4', 'video/webm'])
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
  using (bucket_id in ('post-images', 'avatars', 'post-videos'));

drop policy if exists "Users can upload into their own storage folder" on storage.objects;
create policy "Users can upload into their own storage folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id in ('post-images', 'avatars', 'post-videos')
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

drop policy if exists "Users can delete their own storage files" on storage.objects;
create policy "Users can delete their own storage files"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id in ('post-images', 'avatars', 'post-videos')
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

-- Make the new/updated RPCs visible to PostgREST right away.
notify pgrst, 'reload schema';
