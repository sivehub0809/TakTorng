-- =============================================================================
-- TakTorng — Phase G: notifications
--
-- Apply with:  supabase db push   (or paste into the Supabase SQL editor)
--
-- Adds:
--   - public.notifications (per-recipient rows for likes, comments, replies,
--     follows and reposts; own-row read/update only, no client inserts)
--   - triggers on likes, comments, follows and reposts that fan out
--     notifications, skip self-actions, and dedupe repeated like / repost /
--     follow events
--   - get_notifications(limit, before_created_at, before_id) keyset RPC
--   - Realtime publication for notifications
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. notifications table
--    One row per recipient + event. actor_id is who did it; post_id and
--    comment_id point at the related content and cascade-delete with it.
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,

  constraint notifications_type
    check (type in ('like', 'comment', 'reply', 'follow', 'repost')),
  constraint notifications_no_self
    check (recipient_id <> actor_id),
  constraint notifications_refs
    check (
      (type in ('like', 'repost') and post_id is not null and comment_id is null)
      or (type in ('comment', 'reply') and post_id is not null and comment_id is not null)
      or (type = 'follow' and post_id is null and comment_id is null)
    )
);

comment on table public.notifications is
  'Per-recipient notifications for likes, comments, replies, follows and reposts. Created only by triggers; recipients can read and mark their own rows read.';

-- -----------------------------------------------------------------------------
-- 2. Indexes
--    - inbox page newest first, keyset-friendly (created_at, id)
--    - unread badge count
--    - cascade deletes on post / comment
--    - partial unique indexes dedupe repeated notifications from the same actor
-- -----------------------------------------------------------------------------
create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc, id desc);

create index if not exists notifications_unread_idx
  on public.notifications (recipient_id, created_at desc)
  where read_at is null;

create index if not exists notifications_post_id_idx
  on public.notifications (post_id);

create index if not exists notifications_comment_id_idx
  on public.notifications (comment_id);

create unique index if not exists notifications_like_repost_dedupe_idx
  on public.notifications (recipient_id, actor_id, type, post_id)
  where type in ('like', 'repost');

create unique index if not exists notifications_follow_dedupe_idx
  on public.notifications (recipient_id, actor_id, type)
  where type = 'follow';

create unique index if not exists notifications_comment_dedupe_idx
  on public.notifications (recipient_id, comment_id)
  where comment_id is not null;

-- -----------------------------------------------------------------------------
-- 3. Row Level Security and grants
--    - recipients can read, delete and mark their own rows read
--    - no INSERT grant: the triggers below create rows
-- -----------------------------------------------------------------------------
alter table public.notifications enable row level security;

-- Send the full row on Realtime UPDATE so RLS checks and clients see recipient_id.
alter table public.notifications replica identity full;

revoke all on table public.notifications from public, anon, authenticated;
grant select, delete on table public.notifications to authenticated;
grant update (read_at) on table public.notifications to authenticated;

-- Note: plain auth.uid() (not the (select auth.uid()) initplan form) in these
-- policies: Supabase Realtime's RLS filter for postgres_changes evaluates the
-- SELECT policy for the subscribing user, and the simple form is the one it
-- fully supports. The notifications table has a recipient index, so the
-- per-row cost is negligible.
drop policy if exists "Users can read their own notifications" on public.notifications;
create policy "Users can read their own notifications"
  on public.notifications
  for select
  to authenticated
  using (auth.uid() = recipient_id);

drop policy if exists "Users can mark their own notifications read" on public.notifications;
create policy "Users can mark their own notifications read"
  on public.notifications
  for update
  to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

drop policy if exists "Users can delete their own notifications" on public.notifications;
create policy "Users can delete their own notifications"
  on public.notifications
  for delete
  to authenticated
  using (auth.uid() = recipient_id);

-- -----------------------------------------------------------------------------
-- 4. Trigger functions
--    Security definer so other users' actions can insert rows for the
--    recipient. Each function skips self-notifications and uses
--    "on conflict do nothing" so repeated like / repost / follow churn does not
--    flood the inbox. Functions are not executable by client roles.
-- -----------------------------------------------------------------------------

-- 4a. Like -> notify the post author.
create or replace function public.notify_on_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_author uuid;
begin
  select p.author_id
    into v_post_author
  from public.posts p
  where p.id = new.post_id;

  if v_post_author is not null and v_post_author <> new.user_id then
    insert into public.notifications (recipient_id, actor_id, type, post_id)
    values (v_post_author, new.user_id, 'like', new.post_id)
    on conflict do nothing;
  end if;

  return new;
end;
$$;

comment on function public.notify_on_like() is
  'Trigger function: notifies the post author when someone else likes their post.';

revoke all on function public.notify_on_like() from public, anon, authenticated;

drop trigger if exists notifications_on_like on public.likes;
create trigger notifications_on_like
  after insert on public.likes
  for each row execute function public.notify_on_like();

-- 4b. Repost -> notify the post author.
create or replace function public.notify_on_repost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_author uuid;
begin
  select p.author_id
    into v_post_author
  from public.posts p
  where p.id = new.post_id;

  if v_post_author is not null and v_post_author <> new.user_id then
    insert into public.notifications (recipient_id, actor_id, type, post_id)
    values (v_post_author, new.user_id, 'repost', new.post_id)
    on conflict do nothing;
  end if;

  return new;
end;
$$;

comment on function public.notify_on_repost() is
  'Trigger function: notifies the post author when someone else reposts their post.';

revoke all on function public.notify_on_repost() from public, anon, authenticated;

drop trigger if exists notifications_on_repost on public.reposts;
create trigger notifications_on_repost
  after insert on public.reposts
  for each row execute function public.notify_on_repost();

-- 4c. Follow -> notify the followed profile.
create or replace function public.notify_on_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.following_id <> new.follower_id then
    insert into public.notifications (recipient_id, actor_id, type)
    values (new.following_id, new.follower_id, 'follow')
    on conflict do nothing;
  end if;

  return new;
end;
$$;

comment on function public.notify_on_follow() is
  'Trigger function: notifies the followed profile when someone else follows them.';

revoke all on function public.notify_on_follow() from public, anon, authenticated;

drop trigger if exists notifications_on_follow on public.follows;
create trigger notifications_on_follow
  after insert on public.follows
  for each row execute function public.notify_on_follow();

-- 4d. Comment / reply -> notify the post author and, for a reply, the parent
--     comment author. If the parent author is also the post author they get a
--     single "reply" notification; otherwise the post author gets a "comment"
--     notification and the parent author gets a "reply" notification.
create or replace function public.notify_on_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_author uuid;
  v_parent_author uuid;
begin
  select p.author_id
    into v_post_author
  from public.posts p
  where p.id = new.post_id;

  if new.parent_id is not null then
    select c.author_id
      into v_parent_author
    from public.comments c
    where c.id = new.parent_id;

    if v_parent_author is not null and v_parent_author <> new.author_id then
      insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
      values (v_parent_author, new.author_id, 'reply', new.post_id, new.id)
      on conflict do nothing;
    end if;

    if v_post_author is not null
       and v_post_author <> new.author_id
       and v_post_author is distinct from v_parent_author then
      insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
      values (v_post_author, new.author_id, 'comment', new.post_id, new.id)
      on conflict do nothing;
    end if;
  else
    if v_post_author is not null and v_post_author <> new.author_id then
      insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
      values (v_post_author, new.author_id, 'comment', new.post_id, new.id)
      on conflict do nothing;
    end if;
  end if;

  return new;
end;
$$;

comment on function public.notify_on_comment() is
  'Trigger function: notifies the post author of comments and the parent comment author of replies, skipping self-notifications.';

revoke all on function public.notify_on_comment() from public, anon, authenticated;

drop trigger if exists notifications_on_comment on public.comments;
create trigger notifications_on_comment
  after insert on public.comments
  for each row execute function public.notify_on_comment();

-- -----------------------------------------------------------------------------
-- 5. get_notifications(limit, before_created_at, before_id)
--    Newest-first keyset page for the caller's inbox, joined with actor info
--    and a short preview of the related post or comment. Security invoker:
--    RLS on notifications / profiles / posts / comments applies.
-- -----------------------------------------------------------------------------
create or replace function public.get_notifications(
  p_limit integer default 20,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  type text,
  actor_id uuid,
  username text,
  display_name text,
  avatar_url text,
  post_id uuid,
  post_body text,
  post_media_kind text,
  comment_id uuid,
  comment_body text,
  created_at timestamptz,
  read_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    n.id,
    n.type,
    n.actor_id,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    n.post_id,
    p.body,
    (
      select m.kind
      from public.post_media m
      where m.post_id = p.id
      order by m.position
      limit 1
    ) as post_media_kind,
    n.comment_id,
    c.body,
    n.created_at,
    n.read_at
  from public.notifications n
  join public.profiles pr on pr.id = n.actor_id
  left join public.posts p on p.id = n.post_id
  left join public.comments c on c.id = n.comment_id
  where n.recipient_id = (select auth.uid())
    and (
      p_before_created_at is null
      or (n.created_at, n.id) < (
        p_before_created_at,
        coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
      )
    )
  order by n.created_at desc, n.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 30);
$$;

comment on function public.get_notifications(integer, timestamptz, uuid) is
  'Newest-first keyset page (max 30) of the caller''s notifications joined with actor profile and post/comment preview info. Security invoker; authenticated only.';

revoke all on function public.get_notifications(integer, timestamptz, uuid) from public, anon;
grant execute on function public.get_notifications(integer, timestamptz, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Realtime: publish notifications so unread badges and the inbox update live
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'notifications'
    ) then
      execute 'alter publication supabase_realtime add table public.notifications';
    end if;
  end if;
end
$$;

-- Make the new/updated RPCs visible to PostgREST right away.
notify pgrst, 'reload schema';
