-- =============================================================================
-- TakTorng - Direct messages (1:1 rich chat: text, media, voice, replies,
-- reactions, edit/delete, read receipts, typing, live alerts)
--
-- Apply by pasting this whole file into the Supabase SQL Editor (project
-- hjfophaneotndhcubuag) and running it once. It is safe to re-run: tables use
-- IF NOT EXISTS, upgraded columns use ADD COLUMN IF NOT EXISTS, and functions,
-- triggers, policies and RPCs are replaced in place.
--
-- Adds:
--   - public.conversations, public.conversation_members, public.messages,
--     public.message_reactions
--   - RLS + grants: members read their conversations/messages/reactions;
--     clients insert messages only as themselves (with an idempotent client_id);
--     edits, deletes, reactions and read cursors change only through RPCs
--   - RPCs: get_or_create_dm, get_conversations, get_conversation,
--     get_messages, get_chat_message, mark_conversation_read,
--     get_unread_message_count, edit_message, delete_message,
--     toggle_message_reaction
--   - triggers that maintain conversation summaries + read cursors, validate
--     replies, and Broadcast messages / edits / deletes / reactions / read
--     receipts through Supabase Realtime (private topics:
--     conversation:<id>, user:<uid>)
--   - private chat-media Storage bucket + member-scoped Storage policies
--   - private Realtime authorization policies for conversation:<id>,
--     typing:<id> (client typing signals only) and user:<uid>
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables
--    conversations: one direct thread per unique unordered pair of profiles
--    (direct_key = least:greatest), with a denormalized last-message summary
--    so the chat list is one indexed query.
--    conversation_members: membership + per-user read cursor (a single
--    last_read_seq, never one row per message).
--    messages: server-ordered by identity seq; client_id makes optimistic send
--    retries idempotent (unique per sender). Soft-deleted rows keep their place
--    in reply chains; media lives in the private chat-media bucket.
--    message_reactions: one emoji reaction per (message, user).
-- -----------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct',
  direct_key text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  last_message_seq bigint not null default 0,
  last_message_preview text,
  last_message_sender_id uuid references public.profiles (id) on delete set null,
  last_message_kind text not null default 'text'
);

-- Columns added since the first chat migration revision (upgrade safety).
alter table public.conversations
  add column if not exists last_message_kind text not null default 'text';

alter table public.conversations
  drop constraint if exists conversations_kind;
alter table public.conversations
  add constraint conversations_kind check (kind in ('direct'));

alter table public.conversations
  drop constraint if exists conversations_last_message_seq_nonnegative;
alter table public.conversations
  add constraint conversations_last_message_seq_nonnegative
  check (last_message_seq >= 0);

alter table public.conversations
  drop constraint if exists conversations_last_message_kind;
alter table public.conversations
  add constraint conversations_last_message_kind
  check (last_message_kind in ('text', 'image', 'video', 'audio'));

create unique index if not exists conversations_direct_key_unique
  on public.conversations (direct_key);

comment on table public.conversations is
  'One row per conversation. Direct chats are deduped by direct_key (ordered pair of user ids). last_message_* is maintained by trigger for the chat list.';

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_seq bigint not null default 0,
  last_read_at timestamptz,

  primary key (conversation_id, user_id)
);

alter table public.conversation_members
  drop constraint if exists conversation_members_last_read_nonnegative;
alter table public.conversation_members
  add constraint conversation_members_last_read_nonnegative
  check (last_read_seq >= 0);

comment on table public.conversation_members is
  'Conversation membership and each member''s read cursor (last_read_seq). Updated only by get_or_create_dm, mark_conversation_read and the message trigger; clients can only select.';

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  seq bigint generated always as identity,
  kind text not null default 'text',
  body text not null default '',
  client_id uuid not null,
  reply_to_id uuid references public.messages (id) on delete set null,
  media_path text,
  media_mime text,
  media_duration_ms integer,
  media_width integer,
  media_height integer,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

-- Columns added since the first chat migration revision (upgrade safety).
alter table public.messages
  add column if not exists kind text not null default 'text';
alter table public.messages
  add column if not exists reply_to_id uuid references public.messages (id) on delete set null;
alter table public.messages
  add column if not exists media_path text;
alter table public.messages
  add column if not exists media_mime text;
alter table public.messages
  add column if not exists media_duration_ms integer;
alter table public.messages
  add column if not exists media_width integer;
alter table public.messages
  add column if not exists media_height integer;
alter table public.messages
  add column if not exists edited_at timestamptz;
alter table public.messages
  add column if not exists deleted_at timestamptz;

create unique index if not exists messages_sender_client_unique
  on public.messages (sender_id, client_id);

alter table public.messages
  drop constraint if exists messages_kind_check;
alter table public.messages
  add constraint messages_kind_check
  check (kind in ('text', 'image', 'video', 'audio'));

alter table public.messages
  drop constraint if exists messages_body_check;
alter table public.messages
  add constraint messages_body_check
  check (
    (
      deleted_at is not null
      and body = ''
      and media_path is null
    )
    or (
      deleted_at is null
      and char_length(body) between 1 and 4000
      and btrim(body) <> ''
    )
    or (
      deleted_at is null
      and body = ''
      and kind in ('image', 'video', 'audio')
      and media_path is not null
    )
  );

alter table public.messages
  drop constraint if exists messages_media_duration_nonnegative;
alter table public.messages
  add constraint messages_media_duration_nonnegative
  check (media_duration_ms is null or media_duration_ms >= 0);

comment on table public.messages is
  'Direct chat messages. seq orders rows and keyset-paginates; client_id makes optimistic sends idempotent; deleted rows keep their row (soft delete) so replies can point at them.';

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),

  primary key (message_id, user_id)
);

alter table public.message_reactions
  drop constraint if exists message_reactions_emoji_check;
alter table public.message_reactions
  add constraint message_reactions_emoji_check
  check (char_length(emoji) between 1 and 32 and btrim(emoji) <> '' and emoji !~ '\s');

comment on table public.message_reactions is
  'One emoji reaction per (message, user), toggled through toggle_message_reaction. Broadcast by trigger.';

-- Upgrade existing summaries from the first revision.
update public.conversations c
   set last_message_kind = coalesce(
     (
       select m.kind
       from public.messages m
       where m.conversation_id = c.id
         and m.seq = c.last_message_seq
     ),
     'text'
   )
 where c.last_message_seq > 0
   and c.last_message_kind = 'text';

-- -----------------------------------------------------------------------------
-- 2. Indexes
-- -----------------------------------------------------------------------------
create index if not exists conversation_members_user_idx
  on public.conversation_members (user_id, conversation_id);

create index if not exists messages_conversation_seq_idx
  on public.messages (conversation_id, seq desc);

create index if not exists messages_sender_id_idx
  on public.messages (sender_id);

-- -----------------------------------------------------------------------------
-- 3. Row Level Security and grants
--    Membership checks go through a security-definer helper so RLS policies
--    never recurse on conversation_members.
-- -----------------------------------------------------------------------------
create or replace function public.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = (select auth.uid())
  );
$$;

comment on function public.is_conversation_member(uuid) is
  'True when the signed-in caller is a member of the conversation. Security definer to avoid RLS recursion on conversation_members.';

revoke all on function public.is_conversation_member(uuid) from public, anon;
grant execute on function public.is_conversation_member(uuid) to authenticated;

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;

revoke all on table public.conversations from public, anon, authenticated;
revoke all on table public.conversation_members from public, anon, authenticated;
revoke all on table public.messages from public, anon, authenticated;
revoke all on table public.message_reactions from public, anon, authenticated;

-- Members can read their conversations/messages/reactions and insert messages
-- as themselves. Edits, deletes, reactions, membership and summaries are owned
-- by the RPCs and triggers below (no direct update/delete grants).
grant select on table public.conversations to authenticated;
grant select on table public.conversation_members to authenticated;
grant select on table public.messages to authenticated;
grant insert (
  conversation_id, sender_id, body, client_id, kind, reply_to_id,
  media_path, media_mime, media_duration_ms, media_width, media_height
) on table public.messages to authenticated;
grant select on table public.message_reactions to authenticated;

drop policy if exists "Members can read their conversations" on public.conversations;
create policy "Members can read their conversations"
  on public.conversations
  for select
  to authenticated
  using (public.is_conversation_member(id));

drop policy if exists "Members can read conversation memberships" on public.conversation_members;
create policy "Members can read conversation memberships"
  on public.conversation_members
  for select
  to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists "Members can read messages" on public.messages;
create policy "Members can read messages"
  on public.messages
  for select
  to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists "Members can send messages as themselves" on public.messages;
create policy "Members can send messages as themselves"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and public.is_conversation_member(conversation_id)
  );

drop policy if exists "Members can read message reactions" on public.message_reactions;
create policy "Members can read message reactions"
  on public.message_reactions
  for select
  to authenticated
  using (public.is_conversation_member(conversation_id));

-- -----------------------------------------------------------------------------
-- 4. Trigger helper functions
--    Security definer so the opposite participant can be updated/broadcast to.
--    Realtime sends are wrapped so a Realtime hiccup can never fail the write.
-- -----------------------------------------------------------------------------

-- 4a. Full message payload shared by RPCs and Realtime broadcasts: the message
--     plus sender profile, reply preview and grouped reaction rows.
create or replace function public.chat_message_payload(p_message_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'conversation_id', m.conversation_id,
    'sender_id', m.sender_id,
    'seq', m.seq,
    'kind', m.kind,
    'body', m.body,
    'client_id', m.client_id,
    'media_path', case when m.deleted_at is null then m.media_path else null end,
    'media_mime', case when m.deleted_at is null then m.media_mime else null end,
    'media_duration_ms', case when m.deleted_at is null then m.media_duration_ms else null end,
    'media_width', case when m.deleted_at is null then m.media_width else null end,
    'media_height', case when m.deleted_at is null then m.media_height else null end,
    'reply_to_id', m.reply_to_id,
    'reply_body', case when r.id is null or r.deleted_at is not null then null else left(r.body, 300) end,
    'reply_kind', case when r.id is null then null else r.kind end,
    'reply_sender_id', r.sender_id,
    'reply_sender_name', case when r.id is null then null else coalesce(nullif(rp.display_name, ''), rp.username) end,
    'reply_deleted', (r.id is not null and r.deleted_at is not null),
    'edited_at', m.edited_at,
    'deleted_at', m.deleted_at,
    'created_at', m.created_at,
    'reactions', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('user_id', mr.user_id, 'emoji', mr.emoji)
          order by mr.created_at
        )
        from public.message_reactions mr
        where mr.message_id = m.id
          and m.deleted_at is null
      ),
      '[]'::jsonb
    ),
    'sender_username', sp.username,
    'sender_display_name', coalesce(nullif(sp.display_name, ''), sp.username),
    'sender_avatar_url', sp.avatar_url,
    'preview', case when m.deleted_at is null then left(btrim(m.body), 140) else '' end
  )
  from public.messages m
  join public.profiles sp on sp.id = m.sender_id
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id;
$$;

comment on function public.chat_message_payload(uuid) is
  'Message JSON payload (profile, reply preview, reactions) for RPC responses and Realtime broadcasts. Internal only.';

revoke all on function public.chat_message_payload(uuid) from public, anon, authenticated;

-- 4b. Validate that a reply points at a message in the same conversation.
create or replace function public.validate_message_reply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reply_to_id is not null then
    if not exists (
      select 1
      from public.messages m
      where m.id = new.reply_to_id
        and m.conversation_id = new.conversation_id
    ) then
      raise exception 'Reply target is not in this conversation' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.validate_message_reply() from public, anon, authenticated;

drop trigger if exists messages_validate_reply on public.messages;
create trigger messages_validate_reply
  before insert on public.messages
  for each row execute function public.validate_message_reply();

-- 4c. After a message insert: update the conversation summary (only when this
--     message has the newest seq), advance the sender's own read cursor and
--     broadcast the full message to the conversation topic + each member's user
--     topic (the latter drives the chat list, alerts and unread badge).
create or replace function public.handle_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_preview text;
  v_payload jsonb;
  v_member record;
begin
  v_preview := nullif(left(btrim(new.body), 200), '');

  update public.conversations c
     set last_message_at = new.created_at,
         last_message_seq = new.seq,
         last_message_preview = v_preview,
         last_message_sender_id = new.sender_id,
         last_message_kind = new.kind
   where c.id = new.conversation_id
     and c.last_message_seq < new.seq;

  update public.conversation_members cm
     set last_read_seq = new.seq,
         last_read_at = now()
   where cm.conversation_id = new.conversation_id
     and cm.user_id = new.sender_id
     and cm.last_read_seq < new.seq;

  v_payload := public.chat_message_payload(new.id);

  begin
    perform realtime.send(
      payload => v_payload,
      event => 'message',
      topic => 'conversation:' || new.conversation_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat message broadcast (conversation) failed: %', sqlerrm;
  end;

  for v_member in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
  loop
    begin
      perform realtime.send(
        payload => v_payload || jsonb_build_object('for_user_id', v_member.user_id),
        event => 'message',
        topic => 'user:' || v_member.user_id::text,
        private => true
      );
    exception when others then
      raise warning 'chat message broadcast (user) failed: %', sqlerrm;
    end;
  end loop;

  return new;
end;
$$;

comment on function public.handle_new_message() is
  'After insert on messages: update conversation summary + sender read cursor, then broadcast the message to conversation and member user topics.';

revoke all on function public.handle_new_message() from public, anon, authenticated;

drop trigger if exists messages_after_insert on public.messages;
create trigger messages_after_insert
  after insert on public.messages
  for each row execute function public.handle_new_message();

-- 4d. After a message edit or soft delete: recompute the conversation summary
--     (edits update the preview when they touch the last message; deletes fall
--     back to the newest remaining message), then broadcast the changed full
--     payload to the conversation topic and a lightweight refresh event to the
--     members' user topics (chat list preview + unread recount).
create or replace function public.handle_message_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_latest record;
  v_payload jsonb;
  v_member record;
  v_event text;
  v_change text;
begin
  if new.deleted_at is not null and old.deleted_at is null then
    select m.seq, m.created_at, m.sender_id, m.kind, m.body
      into v_latest
      from public.messages m
      where m.conversation_id = new.conversation_id
        and m.deleted_at is null
      order by m.seq desc
      limit 1;

    if v_latest.seq is not null then
      update public.conversations c
         set last_message_at = v_latest.created_at,
             last_message_seq = v_latest.seq,
             last_message_preview = nullif(left(btrim(v_latest.body), 200), ''),
             last_message_sender_id = v_latest.sender_id,
             last_message_kind = v_latest.kind
       where c.id = new.conversation_id;
    else
      update public.conversations c
         set last_message_seq = 0,
             last_message_preview = null,
             last_message_sender_id = null,
             last_message_kind = 'text'
       where c.id = new.conversation_id;
    end if;

    v_event := 'message_delete';
    v_change := 'delete';
  elsif new.deleted_at is null and new.body is distinct from old.body then
    update public.conversations c
       set last_message_preview = nullif(left(btrim(new.body), 200), '')
     where c.id = new.conversation_id
       and c.last_message_seq = new.seq;

    v_event := 'message_edit';
    v_change := 'edit';
  else
    return new;
  end if;

  v_payload := public.chat_message_payload(new.id);

  begin
    perform realtime.send(
      payload => v_payload,
      event => v_event,
      topic => 'conversation:' || new.conversation_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat message update broadcast (conversation) failed: %', sqlerrm;
  end;

  for v_member in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
  loop
    begin
      perform realtime.send(
        payload => jsonb_build_object(
          'conversation_id', new.conversation_id,
          'message_id', new.id,
          'change', v_change,
          'for_user_id', v_member.user_id
        ),
        event => 'update',
        topic => 'user:' || v_member.user_id::text,
        private => true
      );
    exception when others then
      raise warning 'chat message update broadcast (user) failed: %', sqlerrm;
    end;
  end loop;

  return new;
end;
$$;

comment on function public.handle_message_update() is
  'After edit/soft-delete of a message: recompute conversation summary and broadcast message_edit / message_delete + user refresh events.';

revoke all on function public.handle_message_update() from public, anon, authenticated;

drop trigger if exists messages_after_update on public.messages;
create trigger messages_after_update
  after update of body, deleted_at, edited_at on public.messages
  for each row execute function public.handle_message_update();

-- 4e. After a reaction changes: broadcast the single-user delta to the
--     conversation topic (clients apply it idempotently).
create or replace function public.handle_reaction_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message_id uuid;
  v_conversation_id uuid;
  v_user_id uuid;
  v_emoji text;
  v_removed boolean;
  v_seq bigint;
begin
  if tg_op = 'DELETE' then
    v_message_id := old.message_id;
    v_conversation_id := old.conversation_id;
    v_user_id := old.user_id;
    v_emoji := old.emoji;
    v_removed := true;
  else
    v_message_id := new.message_id;
    v_conversation_id := new.conversation_id;
    v_user_id := new.user_id;
    v_emoji := new.emoji;
    v_removed := false;
  end if;

  select m.seq into v_seq
  from public.messages m
  where m.id = v_message_id;

  if v_conversation_id is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  begin
    perform realtime.send(
      payload => jsonb_build_object(
        'conversation_id', v_conversation_id,
        'message_id', v_message_id,
        'message_seq', v_seq,
        'user_id', v_user_id,
        'emoji', v_emoji,
        'removed', v_removed
      ),
      event => 'reaction',
      topic => 'conversation:' || v_conversation_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat reaction broadcast failed: %', sqlerrm;
  end;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.handle_reaction_change() from public, anon, authenticated;

drop trigger if exists message_reactions_after_change on public.message_reactions;
create trigger message_reactions_after_change
  after insert or update or delete on public.message_reactions
  for each row execute function public.handle_reaction_change();

-- 4f. When a member's read cursor advances: broadcast a read receipt to the
--     conversation topic (for live ticks) and that member's user topic (so
--     their other tabs/badge resync).
create or replace function public.notify_conversation_read()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      payload => jsonb_build_object(
        'conversation_id', new.conversation_id,
        'user_id', new.user_id,
        'last_read_seq', new.last_read_seq,
        'last_read_at', new.last_read_at
      ),
      event => 'read',
      topic => 'conversation:' || new.conversation_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat read broadcast (conversation) failed: %', sqlerrm;
  end;

  begin
    perform realtime.send(
      payload => jsonb_build_object(
        'conversation_id', new.conversation_id,
        'user_id', new.user_id,
        'last_read_seq', new.last_read_seq,
        'last_read_at', new.last_read_at,
        'for_user_id', new.user_id
      ),
      event => 'read',
      topic => 'user:' || new.user_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat read broadcast (user) failed: %', sqlerrm;
  end;

  return new;
end;
$$;

comment on function public.notify_conversation_read() is
  'After a conversation member''s last_read_seq changes: broadcast the read receipt to the conversation and the member''s user topic.';

revoke all on function public.notify_conversation_read() from public, anon, authenticated;

drop trigger if exists conversation_members_broadcast_read on public.conversation_members;
create trigger conversation_members_broadcast_read
  after update of last_read_seq on public.conversation_members
  for each row
  when (new.last_read_seq is distinct from old.last_read_seq)
  execute function public.notify_conversation_read();

-- -----------------------------------------------------------------------------
-- 5. RPCs
-- -----------------------------------------------------------------------------

-- 5a. Start (or reuse) the direct conversation between the caller and another
--     profile. Atomic and race-safe through conversations.direct_key + unique
--     index; both memberships are inserted idempotently.
create or replace function public.get_or_create_dm(p_other_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_other_id is null or p_other_id = v_me then
    raise exception 'Choose someone else to chat with' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles pr where pr.id = p_other_id) then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  v_key := least(v_me, p_other_id)::text || ':' || greatest(v_me, p_other_id)::text;

  insert into public.conversations (kind, direct_key, created_by)
  values ('direct', v_key, v_me)
  on conflict (direct_key) do nothing;

  select c.id
    into v_id
  from public.conversations c
  where c.direct_key = v_key;

  if v_id is null then
    raise exception 'Could not create the conversation' using errcode = 'P0001';
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_id, v_me), (v_id, p_other_id)
  on conflict (conversation_id, user_id) do nothing;

  return v_id;
end;
$$;

comment on function public.get_or_create_dm(uuid) is
  'Returns the direct conversation id for the caller and p_other_id, creating it and both memberships atomically if needed. Rejects self and missing profiles.';

revoke all on function public.get_or_create_dm(uuid) from public, anon;
grant execute on function public.get_or_create_dm(uuid) to authenticated;

-- 5b. Chat list page for the caller: one row per conversation with the other
--     member's profile, last-message summary (preview + kind) and this member's
--     unread count (deleted messages do not count). Newest activity first,
--     keyset cursor (last_message_at, conversation id).
drop function if exists public.get_conversations(integer, timestamptz, uuid);
create function public.get_conversations(
  p_limit integer default 20,
  p_before_last_message_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  conversation_id uuid,
  other_user_id uuid,
  other_username text,
  other_display_name text,
  other_avatar_url text,
  last_message_at timestamptz,
  last_message_seq bigint,
  last_message_preview text,
  last_message_sender_id uuid,
  last_message_kind text,
  unread_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as conversation_id,
    other_cm.user_id as other_user_id,
    pr.username as other_username,
    pr.display_name as other_display_name,
    pr.avatar_url as other_avatar_url,
    c.last_message_at,
    c.last_message_seq,
    c.last_message_preview,
    c.last_message_sender_id,
    c.last_message_kind,
    (
      select count(*)
      from public.messages m
      where m.conversation_id = c.id
        and m.sender_id <> cm.user_id
        and m.seq > cm.last_read_seq
        and m.deleted_at is null
    )::bigint as unread_count
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  join public.conversation_members other_cm
    on other_cm.conversation_id = c.id
   and other_cm.user_id <> cm.user_id
  join public.profiles pr on pr.id = other_cm.user_id
  where cm.user_id = (select auth.uid())
    and c.last_message_seq > 0
    and (
      p_before_last_message_at is null
      or (c.last_message_at, c.id) < (
        p_before_last_message_at,
        coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
      )
    )
  order by c.last_message_at desc, c.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

comment on function public.get_conversations(integer, timestamptz, uuid) is
  'Newest-activity-first keyset page (max 50) of the caller''s conversations with the other profile, last message summary (preview + kind) and unread count. Security invoker; authenticated only.';

revoke all on function public.get_conversations(integer, timestamptz, uuid) from public, anon;
grant execute on function public.get_conversations(integer, timestamptz, uuid) to authenticated;

-- 5c. One conversation header for the pushed chat screen, including the other
--     member's read cursor for initial read ticks. Zero rows for non-members.
create or replace function public.get_conversation(p_conversation_id uuid)
returns table (
  conversation_id uuid,
  other_user_id uuid,
  other_username text,
  other_display_name text,
  other_avatar_url text,
  other_last_read_seq bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as conversation_id,
    other_cm.user_id as other_user_id,
    pr.username as other_username,
    pr.display_name as other_display_name,
    pr.avatar_url as other_avatar_url,
    other_cm.last_read_seq as other_last_read_seq
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  join public.conversation_members other_cm
    on other_cm.conversation_id = c.id
   and other_cm.user_id <> cm.user_id
  join public.profiles pr on pr.id = other_cm.user_id
  where c.id = p_conversation_id
    and cm.user_id = (select auth.uid())
  limit 1;
$$;

comment on function public.get_conversation(uuid) is
  'Conversation header for a member (other profile + their read cursor). Returns no rows for non-members. Security invoker; authenticated only.';

revoke all on function public.get_conversation(uuid) from public, anon;
grant execute on function public.get_conversation(uuid) to authenticated;

-- 5d. Message page for a conversation: newest first (client reverses), keyset
--     by seq, with reply preview and reaction rows flattened in. RLS returns
--     no rows when the caller is not a member.
drop function if exists public.get_messages(uuid, bigint, integer);
create function public.get_messages(
  p_conversation_id uuid,
  p_before_seq bigint default null,
  p_limit integer default 30
)
returns table (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  seq bigint,
  kind text,
  body text,
  client_id uuid,
  media_path text,
  media_mime text,
  media_duration_ms integer,
  media_width integer,
  media_height integer,
  reply_to_id uuid,
  reply_body text,
  reply_kind text,
  reply_sender_id uuid,
  reply_sender_name text,
  reply_deleted boolean,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz,
  reactions jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    m.id,
    m.conversation_id,
    m.sender_id,
    m.seq,
    m.kind,
    m.body,
    m.client_id,
    m.media_path,
    m.media_mime,
    m.media_duration_ms,
    m.media_width,
    m.media_height,
    m.reply_to_id,
    case when r.id is null or r.deleted_at is not null then null else left(r.body, 300) end as reply_body,
    case when r.id is null then null else r.kind end as reply_kind,
    r.sender_id as reply_sender_id,
    case when r.id is null then null else coalesce(nullif(rp.display_name, ''), rp.username) end as reply_sender_name,
    (r.id is not null and r.deleted_at is not null) as reply_deleted,
    m.edited_at,
    m.deleted_at,
    m.created_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('user_id', mr.user_id, 'emoji', mr.emoji)
          order by mr.created_at
        )
        from public.message_reactions mr
        where mr.message_id = m.id
          and m.deleted_at is null
      ),
      '[]'::jsonb
    ) as reactions
  from public.messages m
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.conversation_id = p_conversation_id
    and (p_before_seq is null or m.seq < p_before_seq)
  order by m.seq desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50);
$$;

comment on function public.get_messages(uuid, bigint, integer) is
  'Newest-first keyset page (max 50) of messages with seq < p_before_seq, with reply preview and reactions. Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_messages(uuid, bigint, integer) from public, anon;
grant execute on function public.get_messages(uuid, bigint, integer) to authenticated;

-- 5e. One message in the same shape as get_messages (used to settle an
--     optimistic send, including the duplicate 23505 retry path).
create or replace function public.get_chat_message(p_message_id uuid)
returns table (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  seq bigint,
  kind text,
  body text,
  client_id uuid,
  media_path text,
  media_mime text,
  media_duration_ms integer,
  media_width integer,
  media_height integer,
  reply_to_id uuid,
  reply_body text,
  reply_kind text,
  reply_sender_id uuid,
  reply_sender_name text,
  reply_deleted boolean,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz,
  reactions jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    m.id,
    m.conversation_id,
    m.sender_id,
    m.seq,
    m.kind,
    m.body,
    m.client_id,
    m.media_path,
    m.media_mime,
    m.media_duration_ms,
    m.media_width,
    m.media_height,
    m.reply_to_id,
    case when r.id is null or r.deleted_at is not null then null else left(r.body, 300) end as reply_body,
    case when r.id is null then null else r.kind end as reply_kind,
    r.sender_id as reply_sender_id,
    case when r.id is null then null else coalesce(nullif(rp.display_name, ''), rp.username) end as reply_sender_name,
    (r.id is not null and r.deleted_at is not null) as reply_deleted,
    m.edited_at,
    m.deleted_at,
    m.created_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('user_id', mr.user_id, 'emoji', mr.emoji)
          order by mr.created_at
        )
        from public.message_reactions mr
        where mr.message_id = m.id
          and m.deleted_at is null
      ),
      '[]'::jsonb
    ) as reactions
  from public.messages m
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id
  limit 1;
$$;

comment on function public.get_chat_message(uuid) is
  'One message in the get_messages shape (with reply preview and reactions). Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_chat_message(uuid) from public, anon;
grant execute on function public.get_chat_message(uuid) to authenticated;

-- 5f. Advance the caller's read cursor (never backwards, never past the newest
--     message). Security definer; explicit membership check. Returns the new
--     cursor.
create or replace function public.mark_conversation_read(
  p_conversation_id uuid,
  p_last_seq bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_current bigint;
  v_max bigint;
  v_next bigint;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select cm.last_read_seq
    into v_current
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = v_me
  for update;

  if not found then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;

  select coalesce(max(m.seq), 0)
    into v_max
  from public.messages m
  where m.conversation_id = p_conversation_id;

  v_next := least(greatest(coalesce(p_last_seq, 0), 0), v_max);

  if v_next > v_current then
    update public.conversation_members cm
       set last_read_seq = v_next,
           last_read_at = now()
     where cm.conversation_id = p_conversation_id
       and cm.user_id = v_me;
    return v_next;
  end if;

  return v_current;
end;
$$;

comment on function public.mark_conversation_read(uuid, bigint) is
  'Advances the caller''s read cursor to min(p_last_seq, max message seq), never backwards. Security definer with explicit membership check.';

revoke all on function public.mark_conversation_read(uuid, bigint) from public, anon;
grant execute on function public.mark_conversation_read(uuid, bigint) to authenticated;

-- 5g. Total unread messages for the caller across all conversations (tab
--     badge). Deleted messages do not count. Security invoker.
create or replace function public.get_unread_message_count()
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)
  from public.messages m
  join public.conversation_members cm
    on cm.conversation_id = m.conversation_id
   and cm.user_id = (select auth.uid())
  where m.sender_id <> (select auth.uid())
    and m.seq > cm.last_read_seq
    and m.deleted_at is null;
$$;

comment on function public.get_unread_message_count() is
  'Total unread incoming messages for the caller across conversations. Security invoker; authenticated only.';

revoke all on function public.get_unread_message_count() from public, anon;
grant execute on function public.get_unread_message_count() to authenticated;

-- 5h. Edit one of the caller's own messages (text body / media caption).
--     Returns the updated full payload. Security definer; sender check.
create or replace function public.edit_message(p_message_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_msg public.messages%rowtype;
  v_body text;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_msg
  from public.messages m
  where m.id = p_message_id
  for update;

  if v_msg.id is null then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  if v_msg.sender_id <> v_me then
    raise exception 'Only the sender can edit a message' using errcode = '42501';
  end if;
  if v_msg.deleted_at is not null then
    raise exception 'Message was deleted' using errcode = '22023';
  end if;

  v_body := btrim(coalesce(p_body, ''));

  if v_msg.kind = 'text' and v_body = '' then
    raise exception 'Message cannot be empty' using errcode = '22023';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'Message is too long' using errcode = '22023';
  end if;

  if v_body is distinct from v_msg.body then
    update public.messages m
       set body = v_body,
           edited_at = now()
     where m.id = p_message_id;
  end if;

  return public.chat_message_payload(p_message_id);
end;
$$;

comment on function public.edit_message(uuid, text) is
  'Edit the caller''s own non-deleted message body (media caption may be cleared, text may not). Security definer; sender check; trigger broadcasts the edit.';

revoke all on function public.edit_message(uuid, text) from public, anon;
grant execute on function public.edit_message(uuid, text) to authenticated;

-- 5i. Soft-delete one of the caller's own messages: clears body/media pointers
--     and reactions, keeps the row as a tombstone for replies, and lets the
--     update trigger recompute the conversation summary + broadcast the delete.
create or replace function public.delete_message(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_msg public.messages%rowtype;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_msg
  from public.messages m
  where m.id = p_message_id
  for update;

  if v_msg.id is null then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  if v_msg.sender_id <> v_me then
    raise exception 'Only the sender can delete a message' using errcode = '42501';
  end if;
  if v_msg.deleted_at is not null then
    return public.chat_message_payload(p_message_id);
  end if;

  delete from public.message_reactions mr
  where mr.message_id = p_message_id;

  update public.messages m
     set body = '',
         media_path = null,
         media_mime = null,
         media_duration_ms = null,
         media_width = null,
         media_height = null,
         deleted_at = now()
   where m.id = p_message_id;

  return public.chat_message_payload(p_message_id);
end;
$$;

comment on function public.delete_message(uuid) is
  'Soft-delete the caller''s own message (clears content/reactions, sets deleted_at). Security definer; sender check; trigger recomputes summary and broadcasts.';

revoke all on function public.delete_message(uuid) from public, anon;
grant execute on function public.delete_message(uuid) to authenticated;

-- 5j. Toggle the caller's reaction on a message: same emoji again removes it,
--     a different emoji replaces it. Returns the caller's new emoji or null.
--     The reaction trigger broadcasts the delta to the conversation topic.
create or replace function public.toggle_message_reaction(
  p_message_id uuid,
  p_emoji text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_conversation_id uuid;
  v_deleted_at timestamptz;
  v_existing text;
  v_emoji text := btrim(coalesce(p_emoji, ''));
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select m.conversation_id, m.deleted_at
    into v_conversation_id, v_deleted_at
  from public.messages m
  where m.id = p_message_id;

  if v_conversation_id is null then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  if not public.is_conversation_member(v_conversation_id) then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;
  if v_deleted_at is not null then
    raise exception 'Message was deleted' using errcode = '22023';
  end if;
  if char_length(v_emoji) < 1 or char_length(v_emoji) > 32 or v_emoji ~ '\s' then
    raise exception 'Invalid reaction' using errcode = '22023';
  end if;

  select mr.emoji
    into v_existing
  from public.message_reactions mr
  where mr.message_id = p_message_id
    and mr.user_id = v_me;

  if v_existing is not null and v_existing = v_emoji then
    delete from public.message_reactions mr
    where mr.message_id = p_message_id
      and mr.user_id = v_me;
    return null;
  elsif v_existing is not null then
    update public.message_reactions mr
       set emoji = v_emoji
     where mr.message_id = p_message_id
       and mr.user_id = v_me;
    return v_emoji;
  else
    insert into public.message_reactions (message_id, user_id, conversation_id, emoji)
    values (p_message_id, v_me, v_conversation_id, v_emoji);
    return v_emoji;
  end if;
end;
$$;

comment on function public.toggle_message_reaction(uuid, text) is
  'Toggle the caller''s own reaction on a non-deleted message in a conversation they belong to. Returns the new emoji or null when removed.';

revoke all on function public.toggle_message_reaction(uuid, text) from public, anon;
grant execute on function public.toggle_message_reaction(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Private Realtime Broadcast policies (realtime.messages)
--    Database broadcasts go to 'conversation:<id>' and 'user:<uid>' (receivers
--    only; clients cannot send on those topics). Client typing signals use the
--    separate 'typing:<id>' topic so untrusted client events never share a
--    topic with database message/read/edit/delete/reaction events.
--    Do not alter table realtime.messages: RLS is already enabled and the
--    table is managed by Supabase.
-- -----------------------------------------------------------------------------
create or replace function public.can_read_chat_topic(p_topic text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select
    case
      when p_topic ~* '^conversation:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_conversation_member(substring(p_topic from 14)::uuid)
      when p_topic ~* '^typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_conversation_member(substring(p_topic from 8)::uuid)
      when p_topic ~* '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then substring(p_topic from 6)::uuid = (select auth.uid())
      else false
    end;
$$;

comment on function public.can_read_chat_topic(text) is
  'Realtime authorization: authenticated members may receive broadcasts on their conversation/typing topics and their own user topic.';

create or replace function public.can_send_chat_topic(p_topic text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select
    case
      when p_topic ~* '^typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_conversation_member(substring(p_topic from 8)::uuid)
      else false
    end;
$$;

comment on function public.can_send_chat_topic(text) is
  'Realtime authorization: authenticated members may send client broadcasts (typing) only on their conversation''s typing topic.';

revoke all on function public.can_read_chat_topic(text) from public, anon;
revoke all on function public.can_send_chat_topic(text) from public, anon;
grant execute on function public.can_read_chat_topic(text) to authenticated;
grant execute on function public.can_send_chat_topic(text) to authenticated;

drop policy if exists "chat members can receive chat broadcasts" on realtime.messages;
create policy "chat members can receive chat broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.can_read_chat_topic((select realtime.topic()))
  );

drop policy if exists "chat members can send typing broadcasts" on realtime.messages;
create policy "chat members can send typing broadcasts"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and public.can_send_chat_topic((select realtime.topic()))
  );

-- -----------------------------------------------------------------------------
-- 7. Private chat media Storage (bucket + member-scoped policies)
--    Path layout: <conversation_id>/<uploader_id>/<file>. Only members of the
--    conversation can read; only an uploader can write/update/delete inside
--    their own folder, and only while they are a member.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  26214400,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/webm', 'video/quicktime',
    'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/x-m4a'
  ]
)
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.chat_media_conversation_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
      then split_part(p_name, '/', 1)::uuid
    else null
  end;
$$;

create or replace function public.chat_media_owner_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
      then split_part(p_name, '/', 2)::uuid
    else null
  end;
$$;

comment on function public.chat_media_conversation_id(text) is
  'Extracts the conversation id from a chat-media object name (<conversation>/<uploader>/<file>) or null when malformed.';

comment on function public.chat_media_owner_id(text) is
  'Extracts the uploader id from a chat-media object name (<conversation>/<uploader>/<file>) or null when malformed.';

revoke all on function public.chat_media_conversation_id(text) from public, anon;
revoke all on function public.chat_media_owner_id(text) from public, anon;
grant execute on function public.chat_media_conversation_id(text) to authenticated;
grant execute on function public.chat_media_owner_id(text) to authenticated;

drop policy if exists "Chat members can read chat media" on storage.objects;
create policy "Chat members can read chat media"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-media'
    and public.chat_media_conversation_id(name) is not null
    and public.is_conversation_member(public.chat_media_conversation_id(name))
  );

drop policy if exists "Chat members can upload their own chat media" on storage.objects;
create policy "Chat members can upload their own chat media"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-media'
    and public.chat_media_owner_id(name) = (select auth.uid())
    and public.is_conversation_member(public.chat_media_conversation_id(name))
  );

drop policy if exists "Chat members can update their own chat media" on storage.objects;
create policy "Chat members can update their own chat media"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'chat-media'
    and public.chat_media_owner_id(name) = (select auth.uid())
    and public.is_conversation_member(public.chat_media_conversation_id(name))
  )
  with check (
    bucket_id = 'chat-media'
    and public.chat_media_owner_id(name) = (select auth.uid())
    and public.is_conversation_member(public.chat_media_conversation_id(name))
  );

drop policy if exists "Chat members can delete their own chat media" on storage.objects;
create policy "Chat members can delete their own chat media"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'chat-media'
    and public.chat_media_owner_id(name) = (select auth.uid())
    and public.is_conversation_member(public.chat_media_conversation_id(name))
  );

-- Make the new RPCs / columns visible to PostgREST right away.
notify pgrst, 'reload schema';
