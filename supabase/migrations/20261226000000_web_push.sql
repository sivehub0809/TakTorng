-- =============================================================================
-- TakTorng - Web Push device notifications (PWA)
--
-- Apply by pasting this whole file into the Supabase SQL Editor (project
-- hjfophaneotndhcubuag) and running it once after the group-chats migration.
-- It is safe to re-run: tables, indexes, triggers and functions are replaced
-- in place. After applying it, set the dispatch URL and secret once:
--
--   insert into public.push_dispatch_config (id, dispatch_url, dispatch_secret, enabled)
--   values (true, 'https://tak-torng.vercel.app/api/push/dispatch', '<PUSH_DISPATCH_SECRET>', true)
--   on conflict (id) do update set
--     dispatch_url = excluded.dispatch_url,
--     dispatch_secret = excluded.dispatch_secret,
--     enabled = excluded.enabled,
--     updated_at = now();
--
-- Adds:
--   - pg_net (in the extensions schema) for async HTTP from triggers
--   - public.push_subscriptions: one row per browser push endpoint, owned by
--     the signed-in user (RLS own-row; writes go through the two RPCs below)
--   - public.push_dispatch_config: single private row with the dispatch URL
--     and shared secret (no client grants)
--   - authenticated RPCs upsert_push_subscription / delete_push_subscription
--   - secret-gated service RPCs push_dispatch_subscriptions /
--     push_dispatch_delete_endpoints (callable with the anon key)
--   - after-insert triggers on public.messages and public.notifications that
--     POST every new chat message and feed notification to the Vercel push
--     sender (/api/push/dispatch). Push failures are swallowed so they never
--     block the insert.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. pg_net for asynchronous HTTP from Postgres triggers
-- -----------------------------------------------------------------------------
create extension if not exists pg_net with schema extensions;

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint push_subscriptions_endpoint_key unique (endpoint),
  constraint push_subscriptions_endpoint_length
    check (char_length(endpoint) between 1 and 2048 and endpoint like 'https://%'),
  constraint push_subscriptions_p256dh_length
    check (char_length(p256dh) between 1 and 512),
  constraint push_subscriptions_auth_length
    check (char_length(auth) between 1 and 256),
  constraint push_subscriptions_user_agent_length
    check (user_agent is null or char_length(user_agent) <= 300)
);

comment on table public.push_subscriptions is
  'Browser Web Push endpoints for device notifications. One row per endpoint; reassigned to the account that most recently subscribed on that browser. Clients only touch their own rows; writes go through upsert_push_subscription / delete_push_subscription.';

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);

create table if not exists public.push_dispatch_config (
  id boolean primary key default true,
  dispatch_url text not null,
  dispatch_secret text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),

  constraint push_dispatch_config_singleton check (id = true),
  constraint push_dispatch_config_url_length
    check (char_length(dispatch_url) between 12 and 2048 and dispatch_url like 'https://%'),
  constraint push_dispatch_config_secret_length
    check (char_length(dispatch_secret) >= 32)
);

comment on table public.push_dispatch_config is
  'Private single-row configuration for the push dispatch trigger helper (Vercel route URL + shared secret). No client roles have access.';

-- -----------------------------------------------------------------------------
-- 3. Privileges and RLS
-- -----------------------------------------------------------------------------
alter table public.push_subscriptions enable row level security;
alter table public.push_dispatch_config enable row level security;

revoke all on table public.push_subscriptions from public, anon, authenticated;
revoke all on table public.push_dispatch_config from public, anon, authenticated;

grant select, delete on table public.push_subscriptions to authenticated;

drop policy if exists "Users can read their own push subscriptions" on public.push_subscriptions;
create policy "Users can read their own push subscriptions"
  on public.push_subscriptions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users can delete their own push subscriptions" on public.push_subscriptions;
create policy "Users can delete their own push subscriptions"
  on public.push_subscriptions
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- No policies on push_dispatch_config: only security-definer functions and the
-- database owner can read it.

-- -----------------------------------------------------------------------------
-- 4. Authenticated client RPCs (called by /api/push/subscriptions)
-- -----------------------------------------------------------------------------
create or replace function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_endpoint is null or char_length(p_endpoint) not between 1 and 2048
     or p_endpoint not like 'https://%' then
    raise exception 'invalid endpoint' using errcode = '22023';
  end if;
  if p_p256dh is null or char_length(p_p256dh) not between 1 and 512 then
    raise exception 'invalid p256dh' using errcode = '22023';
  end if;
  if p_auth is null or char_length(p_auth) not between 1 and 256 then
    raise exception 'invalid auth' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (
    v_user_id,
    p_endpoint,
    p_p256dh,
    p_auth,
    left(nullif(p_user_agent, ''), 300)
  )
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        updated_at = now();
end;
$$;

comment on function public.upsert_push_subscription(text, text, text, text) is
  'Saves or refreshes the signed-in user''s push subscription for one browser endpoint; the endpoint moves to the current account if another account used this browser before.';

revoke all on function public.upsert_push_subscription(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.upsert_push_subscription(text, text, text, text)
  to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  delete from public.push_subscriptions
  where endpoint = p_endpoint
    and user_id = v_user_id;
end;
$$;

comment on function public.delete_push_subscription(text) is
  'Removes the signed-in user''s push subscription for one browser endpoint (logout or rotated endpoint cleanup).';

revoke all on function public.delete_push_subscription(text)
  from public, anon, authenticated;
grant execute on function public.delete_push_subscription(text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Secret-gated service RPCs (called by /api/push/dispatch with the anon key)
-- -----------------------------------------------------------------------------
create or replace function public.push_dispatch_subscriptions(
  p_secret text,
  p_user_ids uuid[]
)
returns table (
  endpoint text,
  p256dh text,
  auth text
)
language sql
security definer
set search_path = ''
as $$
  select s.endpoint, s.p256dh, s.auth
  from public.push_subscriptions s
  join public.push_dispatch_config c on c.id = true
  where c.enabled
    and c.dispatch_secret = p_secret
    and s.user_id = any(coalesce(p_user_ids, array[]::uuid[]))
  order by s.created_at asc;
$$;

comment on function public.push_dispatch_subscriptions(text, uuid[]) is
  'Secret-gated lookup of device push subscriptions for recipient user ids. Returns no rows unless p_secret matches push_dispatch_config.';

revoke all on function public.push_dispatch_subscriptions(text, uuid[])
  from public, anon, authenticated;
grant execute on function public.push_dispatch_subscriptions(text, uuid[])
  to anon, authenticated;

create or replace function public.push_dispatch_delete_endpoints(
  p_secret text,
  p_endpoints text[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  if not exists (
    select 1
    from public.push_dispatch_config c
    where c.id = true
      and c.dispatch_secret = p_secret
  ) then
    return 0;
  end if;

  delete from public.push_subscriptions
  where endpoint = any(coalesce(p_endpoints, array[]::text[]));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.push_dispatch_delete_endpoints(text, text[]) is
  'Secret-gated removal of expired push endpoints (404/410 from the push service). Returns the number removed.';

revoke all on function public.push_dispatch_delete_endpoints(text, text[])
  from public, anon, authenticated;
grant execute on function public.push_dispatch_delete_endpoints(text, text[])
  to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. Internal trigger helper: POST an event to the Vercel push sender
-- -----------------------------------------------------------------------------
create or replace function public.push_dispatch_event(p_event jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select c.dispatch_url, c.dispatch_secret
    into v_url, v_secret
  from public.push_dispatch_config c
  where c.id = true
    and c.enabled;

  if v_url is null or v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := v_url,
    body := p_event,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    timeout_milliseconds := 5000
  );
end;
$$;

comment on function public.push_dispatch_event(jsonb) is
  'Internal: queues one asynchronous HTTP POST to the push dispatch route using pg_net.';

revoke all on function public.push_dispatch_event(jsonb)
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. Chat message trigger: notify every other conversation member
-- -----------------------------------------------------------------------------
create or replace function public.notify_push_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipients uuid[];
  v_kind text;
  v_title text;
  v_sender text;
begin
  if new.deleted_at is not null then
    return new;
  end if;

  select array_agg(cm.user_id)
    into v_recipients
  from public.conversation_members cm
  where cm.conversation_id = new.conversation_id
    and cm.user_id <> new.sender_id;

  if v_recipients is null or cardinality(v_recipients) = 0 then
    return new;
  end if;

  select c.kind, coalesce(nullif(btrim(c.title), ''), '')
    into v_kind, v_title
  from public.conversations c
  where c.id = new.conversation_id;

  select coalesce(nullif(btrim(p.display_name), ''), p.username, '')
    into v_sender
  from public.profiles p
  where p.id = new.sender_id;

  begin
    perform public.push_dispatch_event(
      jsonb_build_object(
        'type', 'chat_message',
        'recipient_ids', to_jsonb(v_recipients),
        'message_id', new.id,
        'conversation_id', new.conversation_id,
        'conversation_kind', coalesce(v_kind, 'direct'),
        'conversation_title', coalesce(v_title, ''),
        'sender_name', coalesce(v_sender, ''),
        'message_kind', new.kind,
        'message_body', coalesce(new.body, '')
      )
    );
  exception when others then
    -- Device pushes are best effort and must never block sending a message.
    null;
  end;

  return new;
end;
$$;

comment on function public.notify_push_on_message() is
  'Trigger function: queues a Web Push dispatch for every other member of the conversation after a message insert.';

revoke all on function public.notify_push_on_message()
  from public, anon, authenticated;

drop trigger if exists messages_push_notify on public.messages;
create trigger messages_push_notify
  after insert on public.messages
  for each row execute function public.notify_push_on_message();

-- -----------------------------------------------------------------------------
-- 8. Feed notification trigger: likes, comments, replies, follows, reposts
-- -----------------------------------------------------------------------------
create or replace function public.notify_push_on_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text;
  v_actor_username text;
  v_post_body text;
  v_post_media_kind text;
  v_comment_body text;
begin
  select coalesce(nullif(btrim(p.display_name), ''), p.username, ''),
         coalesce(p.username, '')
    into v_actor_name, v_actor_username
  from public.profiles p
  where p.id = new.actor_id;

  if new.post_id is not null then
    select coalesce(p.body, '')
      into v_post_body
    from public.posts p
    where p.id = new.post_id;

    select pm.kind
      into v_post_media_kind
    from public.post_media pm
    where pm.post_id = new.post_id
    order by pm.position asc
    limit 1;
  end if;

  if new.comment_id is not null then
    select coalesce(c.body, '')
      into v_comment_body
    from public.comments c
    where c.id = new.comment_id;
  end if;

  begin
    perform public.push_dispatch_event(
      jsonb_build_object(
        'type', 'feed_notification',
        'recipient_ids', jsonb_build_array(new.recipient_id),
        'notification_id', new.id,
        'actor_name', coalesce(v_actor_name, ''),
        'actor_username', coalesce(v_actor_username, ''),
        'notification_type', new.type,
        'post_id', new.post_id,
        'post_body', coalesce(v_post_body, ''),
        'post_media_kind', coalesce(v_post_media_kind, ''),
        'comment_body', coalesce(v_comment_body, '')
      )
    );
  exception when others then
    -- Device pushes are best effort and must never block creating a notification.
    null;
  end;

  return new;
end;
$$;

comment on function public.notify_push_on_notification() is
  'Trigger function: queues a Web Push dispatch for a newly inserted feed notification (like, comment, reply, follow, repost).';

revoke all on function public.notify_push_on_notification()
  from public, anon, authenticated;

drop trigger if exists notifications_push_notify on public.notifications;
create trigger notifications_push_notify
  after insert on public.notifications
  for each row execute function public.notify_push_on_notification();

-- -----------------------------------------------------------------------------
-- 9. Ask PostgREST to pick up the new tables/functions immediately
-- -----------------------------------------------------------------------------
notify pgrst, 'reload schema';
