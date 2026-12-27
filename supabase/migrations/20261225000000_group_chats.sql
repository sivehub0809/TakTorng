-- =============================================================================
-- TakTorng - Group chats (Phase H2)
--
-- Apply by pasting this whole file into the Supabase SQL Editor (project
-- hjfophaneotndhcubuag) and running it once after the direct-messages
-- migration. It is safe to re-run: columns use ADD COLUMN IF NOT EXISTS and
-- functions/policies are replaced in place.
--
-- Adds:
--   - conversations.kind = 'group' (direct_key becomes nullable; title required
--     and <= 80 chars for groups; avatar_url reserved for a future image)
--   - RPCs: create_group_chat, update_group_title, add_group_members,
--     remove_group_member, leave_group, get_conversation_members
--   - Extended get_conversations / get_conversation / get_messages /
--     get_chat_message / chat_message_payload to carry group metadata and
--     message sender profiles (for sender names in group bubbles)
--   - Group-aware Realtime broadcasts on the existing private conversation:<id>,
--     user:<uid> and typing:<id> topics (membership changes, title edits)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema upgrades
-- -----------------------------------------------------------------------------
alter table public.conversations
  add column if not exists title text;
alter table public.conversations
  add column if not exists avatar_url text;

alter table public.conversations
  alter column direct_key drop not null;

alter table public.conversations
  drop constraint if exists conversations_kind;
alter table public.conversations
  add constraint conversations_kind
  check (kind in ('direct', 'group'));

alter table public.conversations
  drop constraint if exists conversations_direct_key_kind;
alter table public.conversations
  add constraint conversations_direct_key_kind
  check (
    (kind = 'direct' and direct_key is not null)
    or (kind = 'group' and direct_key is null)
  );

alter table public.conversations
  drop constraint if exists conversations_group_title;
alter table public.conversations
  add constraint conversations_group_title
  check (
    kind = 'direct'
    or (
      title is not null
      and char_length(btrim(title)) between 1 and 80
    )
  );

comment on column public.conversations.title is
  'Group chat name (1-80 chars). Null for direct conversations.';
comment on column public.conversations.avatar_url is
  'Reserved optional group avatar storage path/URL. Null shows initials.';

-- -----------------------------------------------------------------------------
-- 2. Internal broadcast helpers (callable only from security-definer RPCs and
--    triggers, never directly by clients).
-- -----------------------------------------------------------------------------
create or replace function public.chat_notify_conversation_topic(
  p_conversation_id uuid,
  p_event text,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      payload => p_payload || jsonb_build_object('conversation_id', p_conversation_id),
      event => p_event,
      topic => 'conversation:' || p_conversation_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat topic broadcast (%) failed: %', p_event, sqlerrm;
  end;
end;
$$;

comment on function public.chat_notify_conversation_topic(uuid, text, jsonb) is
  'Best-effort private broadcast to conversation:<id>. Internal helper; not executable by clients.';

revoke all on function public.chat_notify_conversation_topic(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.chat_notify_conversation_members(
  p_conversation_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member record;
begin
  for v_member in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
  loop
    begin
      perform realtime.send(
        payload => p_payload
          || jsonb_build_object('conversation_id', p_conversation_id)
          || jsonb_build_object('for_user_id', v_member.user_id),
        event => 'update',
        topic => 'user:' || v_member.user_id::text,
        private => true
      );
    exception when others then
      raise warning 'chat membership user broadcast failed: %', sqlerrm;
    end;
  end loop;
end;
$$;

comment on function public.chat_notify_conversation_members(uuid, jsonb) is
  'Best-effort update event to every current member''s user:<uid> topic (chat list/badge refresh). Internal helper; not executable by clients.';

revoke all on function public.chat_notify_conversation_members(uuid, jsonb) from public, anon, authenticated;

create or replace function public.chat_notify_user(
  p_user_id uuid,
  p_conversation_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      payload => p_payload
        || jsonb_build_object('conversation_id', p_conversation_id)
        || jsonb_build_object('for_user_id', p_user_id),
      event => 'update',
      topic => 'user:' || p_user_id::text,
      private => true
    );
  exception when others then
    raise warning 'chat user broadcast failed: %', sqlerrm;
  end;
end;
$$;

comment on function public.chat_notify_user(uuid, uuid, jsonb) is
  'Best-effort update event to one user''s private user:<uid> topic. Internal helper; not executable by clients.';

revoke all on function public.chat_notify_user(uuid, uuid, jsonb) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Extended payload + read RPCs (return shapes changed: drop then create)
-- -----------------------------------------------------------------------------

-- 3a. Full message payload shared by RPCs and Realtime broadcasts. Now also
--     carries conversation kind/title so incoming group alerts can show the
--     group name instead of just the sender's name.
create or replace function public.chat_message_payload(p_message_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'conversation_id', m.conversation_id,
    'conversation_kind', c.kind,
    'conversation_title', c.title,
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
  join public.conversations c on c.id = m.conversation_id
  join public.profiles sp on sp.id = m.sender_id
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id;
$$;

-- 3b. Chat list page: supports direct + group conversations. Group rows have
--     title/avatar, member_count and last_message_sender_name; direct rows keep
--     the other member's profile fields. New empty groups are included.
drop function if exists public.get_conversations(integer, timestamptz, uuid);
create function public.get_conversations(
  p_limit integer default 20,
  p_before_last_message_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  conversation_id uuid,
  kind text,
  title text,
  avatar_url text,
  other_user_id uuid,
  other_username text,
  other_display_name text,
  other_avatar_url text,
  last_message_at timestamptz,
  last_message_seq bigint,
  last_message_preview text,
  last_message_sender_id uuid,
  last_message_sender_name text,
  last_message_kind text,
  unread_count bigint,
  member_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as conversation_id,
    c.kind,
    c.title,
    c.avatar_url,
    other_cm.user_id as other_user_id,
    pr.username as other_username,
    pr.display_name as other_display_name,
    pr.avatar_url as other_avatar_url,
    c.last_message_at,
    c.last_message_seq,
    c.last_message_preview,
    c.last_message_sender_id,
    coalesce(nullif(lsp.display_name, ''), lsp.username) as last_message_sender_name,
    c.last_message_kind,
    (
      select count(*)
      from public.messages m
      where m.conversation_id = c.id
        and m.sender_id <> cm.user_id
        and m.seq > cm.last_read_seq
        and m.deleted_at is null
    )::bigint as unread_count,
    (
      select count(*)
      from public.conversation_members m2
      where m2.conversation_id = c.id
    )::bigint as member_count
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  left join public.conversation_members other_cm
    on c.kind = 'direct'
   and other_cm.conversation_id = c.id
   and other_cm.user_id <> cm.user_id
  left join public.profiles pr on pr.id = other_cm.user_id
  left join public.profiles lsp on lsp.id = c.last_message_sender_id
  where cm.user_id = (select auth.uid())
    and (c.kind = 'group' or c.last_message_seq > 0)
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
  'Newest-activity-first keyset page (max 50) of the caller''s direct and group conversations with last message summary, member count and unread count. Security invoker; authenticated only.';

revoke all on function public.get_conversations(integer, timestamptz, uuid) from public, anon;
grant execute on function public.get_conversations(integer, timestamptz, uuid) to authenticated;

-- 3c. Conversation header for the pushed chat screen. Direct rows carry the
--     other member's profile and read cursor; group rows carry title, owner
--     role and the minimum other-member read cursor (all-read threshold).
drop function if exists public.get_conversation(uuid);
create function public.get_conversation(p_conversation_id uuid)
returns table (
  conversation_id uuid,
  kind text,
  title text,
  avatar_url text,
  other_user_id uuid,
  other_username text,
  other_display_name text,
  other_avatar_url text,
  other_last_read_seq bigint,
  member_count bigint,
  my_role text,
  created_by uuid
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as conversation_id,
    c.kind,
    c.title,
    c.avatar_url,
    other_cm.user_id as other_user_id,
    pr.username as other_username,
    pr.display_name as other_display_name,
    pr.avatar_url as other_avatar_url,
    case
      when c.kind = 'direct' then coalesce(other_cm.last_read_seq, 0)
      else coalesce(
        (
          select min(cm2.last_read_seq)
          from public.conversation_members cm2
          where cm2.conversation_id = c.id
            and cm2.user_id <> cm.user_id
        ),
        0
      )
    end::bigint as other_last_read_seq,
    (
      select count(*)
      from public.conversation_members m2
      where m2.conversation_id = c.id
    )::bigint as member_count,
    case when c.created_by = cm.user_id then 'owner' else 'member' end as my_role,
    c.created_by
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  left join public.conversation_members other_cm
    on c.kind = 'direct'
   and other_cm.conversation_id = c.id
   and other_cm.user_id <> cm.user_id
  left join public.profiles pr on pr.id = other_cm.user_id
  where c.id = p_conversation_id
    and cm.user_id = (select auth.uid())
  limit 1;
$$;

comment on function public.get_conversation(uuid) is
  'Conversation header for a member (kind, group title/role or other profile + read cursor). Returns no rows for non-members. Security invoker; authenticated only.';

revoke all on function public.get_conversation(uuid) from public, anon;
grant execute on function public.get_conversation(uuid) to authenticated;

-- 3d. Message page. Adds sender profile fields for sender names in group
--     bubbles; direct chat still works unchanged.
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
  sender_username text,
  sender_display_name text,
  sender_avatar_url text,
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
    sp.username as sender_username,
    coalesce(nullif(sp.display_name, ''), sp.username) as sender_display_name,
    sp.avatar_url as sender_avatar_url,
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
  join public.profiles sp on sp.id = m.sender_id
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.conversation_id = p_conversation_id
    and (p_before_seq is null or m.seq < p_before_seq)
  order by m.seq desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50);
$$;

comment on function public.get_messages(uuid, bigint, integer) is
  'Newest-first keyset page (max 50) of messages with sender profile, reply preview and reactions. Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_messages(uuid, bigint, integer) from public, anon;
grant execute on function public.get_messages(uuid, bigint, integer) to authenticated;

-- 3e. One message in the same shape as get_messages.
drop function if exists public.get_chat_message(uuid);
create function public.get_chat_message(p_message_id uuid)
returns table (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  sender_username text,
  sender_display_name text,
  sender_avatar_url text,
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
    sp.username as sender_username,
    coalesce(nullif(sp.display_name, ''), sp.username) as sender_display_name,
    sp.avatar_url as sender_avatar_url,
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
  join public.profiles sp on sp.id = m.sender_id
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id
  limit 1;
$$;

comment on function public.get_chat_message(uuid) is
  'One message in the get_messages shape (with sender profile, reply preview and reactions). Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_chat_message(uuid) from public, anon;
grant execute on function public.get_chat_message(uuid) to authenticated;

-- 3f. Members of a conversation (for group info and all-members read ticks).
create or replace function public.get_conversation_members(p_conversation_id uuid)
returns table (
  user_id uuid,
  username text,
  display_name text,
  avatar_url text,
  role text,
  joined_at timestamptz,
  last_read_seq bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    cm.user_id,
    p.username,
    coalesce(nullif(p.display_name, ''), p.username) as display_name,
    p.avatar_url,
    case when c.created_by = cm.user_id then 'owner' else 'member' end as role,
    cm.joined_at,
    cm.last_read_seq
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  join public.profiles p on p.id = cm.user_id
  where cm.conversation_id = p_conversation_id
  order by (c.created_by = cm.user_id) desc, cm.joined_at asc, cm.user_id asc;
$$;

comment on function public.get_conversation_members(uuid) is
  'Members (profile, role, read cursor) of a conversation for its members. Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_conversation_members(uuid) from public, anon;
grant execute on function public.get_conversation_members(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Group management RPCs
-- -----------------------------------------------------------------------------

-- 4a. Create a group with the caller as owner and p_member_ids as members.
create or replace function public.create_group_chat(
  p_title text,
  p_member_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_title text;
  v_members uuid[];
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_title := btrim(coalesce(p_title, ''));
  if char_length(v_title) < 1 then
    raise exception 'Group name cannot be empty' using errcode = '22023';
  end if;
  if char_length(v_title) > 80 then
    raise exception 'Group name is too long' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_members
  from unnest(coalesce(p_member_ids, '{}'::uuid[])) as x
  where x is not null
    and x <> v_me;

  if cardinality(v_members) < 1 then
    raise exception 'Add at least one person' using errcode = '22023';
  end if;
  if cardinality(v_members) > 49 then
    raise exception 'Groups can have up to 50 members' using errcode = '22023';
  end if;

  if (
    select count(*)
    from public.profiles p
    where p.id = any(v_members)
  ) <> cardinality(v_members) then
    raise exception 'One or more people could not be found' using errcode = 'P0002';
  end if;

  insert into public.conversations (kind, direct_key, title, created_by)
  values ('group', null, v_title, v_me)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id)
  select v_id, u
  from unnest(array_append(v_members, v_me)) as u;

  perform public.chat_notify_conversation_members(
    v_id,
    jsonb_build_object('reason', 'group_created')
  );

  return v_id;
end;
$$;

comment on function public.create_group_chat(text, uuid[]) is
  'Creates a group conversation with the caller as owner and the listed profiles as members (1-49 others), notifies member user topics, and returns the new conversation id.';

revoke all on function public.create_group_chat(text, uuid[]) from public, anon;
grant execute on function public.create_group_chat(text, uuid[]) to authenticated;

-- 4b. Rename a group (owner only).
create or replace function public.update_group_title(
  p_conversation_id uuid,
  p_title text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_owner uuid;
  v_title text;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select c.kind, c.created_by
    into v_kind, v_owner
  from public.conversations c
  where c.id = p_conversation_id;

  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
  if not public.is_conversation_member(p_conversation_id) then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;
  if v_kind <> 'group' then
    raise exception 'Only group chats can be edited' using errcode = '22023';
  end if;
  if v_owner is distinct from v_me then
    raise exception 'Only the group owner can edit this group' using errcode = '42501';
  end if;

  v_title := btrim(coalesce(p_title, ''));
  if char_length(v_title) < 1 then
    raise exception 'Group name cannot be empty' using errcode = '22023';
  end if;
  if char_length(v_title) > 80 then
    raise exception 'Group name is too long' using errcode = '22023';
  end if;

  update public.conversations c
     set title = v_title
   where c.id = p_conversation_id;

  perform public.chat_notify_conversation_topic(
    p_conversation_id,
    'membership',
    jsonb_build_object('action', 'updated', 'title', v_title)
  );

  perform public.chat_notify_conversation_members(
    p_conversation_id,
    jsonb_build_object('reason', 'group_updated')
  );
end;
$$;

comment on function public.update_group_title(uuid, text) is
  'Renames a group chat (owner only, 1-80 chars) and broadcasts the change to members.';

revoke all on function public.update_group_title(uuid, text) from public, anon;
grant execute on function public.update_group_title(uuid, text) to authenticated;

-- 4c. Add members to a group (owner only). New members start with their read
--     cursor at the current newest seq so older history does not count unread.
create or replace function public.add_group_members(
  p_conversation_id uuid,
  p_user_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_owner uuid;
  v_last_seq bigint;
  v_to_add uuid[];
  v_current_count integer;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select c.kind, c.created_by, c.last_message_seq
    into v_kind, v_owner, v_last_seq
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
  if not public.is_conversation_member(p_conversation_id) then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;
  if v_kind <> 'group' then
    raise exception 'Only group chats can add members' using errcode = '22023';
  end if;
  if v_owner is distinct from v_me then
    raise exception 'Only the group owner can add people' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_to_add
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as x
  where x is not null
    and x <> v_me
    and not exists (
      select 1
      from public.conversation_members cm
      where cm.conversation_id = p_conversation_id
        and cm.user_id = x
    );

  if cardinality(v_to_add) < 1 then
    raise exception 'Choose someone new to add' using errcode = '22023';
  end if;

  select count(*)
    into v_current_count
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id;

  if v_current_count + cardinality(v_to_add) > 50 then
    raise exception 'Groups can have up to 50 members' using errcode = '22023';
  end if;

  if (
    select count(*)
    from public.profiles p
    where p.id = any(v_to_add)
  ) <> cardinality(v_to_add) then
    raise exception 'One or more people could not be found' using errcode = 'P0002';
  end if;

  insert into public.conversation_members (conversation_id, user_id, last_read_seq, last_read_at)
  select p_conversation_id, u, v_last_seq, now()
  from unnest(v_to_add) as u
  on conflict (conversation_id, user_id) do nothing;

  perform public.chat_notify_conversation_topic(
    p_conversation_id,
    'membership',
    jsonb_build_object('action', 'added', 'user_ids', to_jsonb(v_to_add))
  );

  perform public.chat_notify_conversation_members(
    p_conversation_id,
    jsonb_build_object('reason', 'members_added')
  );

  return cardinality(v_to_add);
end;
$$;

comment on function public.add_group_members(uuid, uuid[]) is
  'Adds one or more profiles to a group (owner only, max 50 members), starting their read cursor at the newest message, then notifies members.';

revoke all on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;

-- 4d. Remove another member from a group (owner only; use leave_group for self).
create or replace function public.remove_group_member(
  p_conversation_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_owner uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select c.kind, c.created_by
    into v_kind, v_owner
  from public.conversations c
  where c.id = p_conversation_id;

  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
  if not public.is_conversation_member(p_conversation_id) then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;
  if v_kind <> 'group' then
    raise exception 'Only group chats can remove members' using errcode = '22023';
  end if;
  if v_owner is distinct from v_me then
    raise exception 'Only the group owner can remove people' using errcode = '42501';
  end if;
  if p_user_id = v_me then
    raise exception 'Use leave group to leave' using errcode = '22023';
  end if;

  delete from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = p_user_id;

  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  perform public.chat_notify_conversation_topic(
    p_conversation_id,
    'membership',
    jsonb_build_object('action', 'removed', 'user_id', p_user_id)
  );

  perform public.chat_notify_conversation_members(
    p_conversation_id,
    jsonb_build_object('reason', 'member_removed')
  );

  perform public.chat_notify_user(
    p_user_id,
    p_conversation_id,
    jsonb_build_object('reason', 'member_removed')
  );
end;
$$;

comment on function public.remove_group_member(uuid, uuid) is
  'Removes a member from a group (owner only; cannot remove self), then notifies remaining and removed members.';

revoke all on function public.remove_group_member(uuid, uuid) from public, anon;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;

-- 4e. Leave a group. Transfers ownership to the earliest-joined remaining
--     member when the owner leaves; deletes the conversation when empty.
create or replace function public.leave_group(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_owner uuid;
  v_remaining integer;
  v_next_owner uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select c.kind, c.created_by
    into v_kind, v_owner
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
  if not public.is_conversation_member(p_conversation_id) then
    raise exception 'Not a conversation member' using errcode = '42501';
  end if;
  if v_kind <> 'group' then
    raise exception 'Only group chats can be left' using errcode = '22023';
  end if;

  select count(*)
    into v_remaining
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id;

  if v_remaining <= 1 then
    delete from public.conversations c
    where c.id = p_conversation_id;
    perform public.chat_notify_user(
      v_me,
      p_conversation_id,
      jsonb_build_object('reason', 'group_deleted')
    );
    return;
  end if;

  if v_owner = v_me then
    select cm.user_id
      into v_next_owner
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id <> v_me
    order by cm.joined_at asc, cm.user_id asc
    limit 1;

    if v_next_owner is not null then
      update public.conversations c
         set created_by = v_next_owner
       where c.id = p_conversation_id;
    end if;
  end if;

  delete from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = v_me;

  perform public.chat_notify_conversation_topic(
    p_conversation_id,
    'membership',
    jsonb_build_object('action', 'left', 'user_id', v_me)
  );

  perform public.chat_notify_conversation_members(
    p_conversation_id,
    jsonb_build_object('reason', 'member_left')
  );

  perform public.chat_notify_user(
    v_me,
    p_conversation_id,
    jsonb_build_object('reason', 'left_group')
  );
end;
$$;

comment on function public.leave_group(uuid) is
  'Removes the caller from a group, transferring ownership if needed or deleting the group when empty, and notifies affected members.';

revoke all on function public.leave_group(uuid) from public, anon;
grant execute on function public.leave_group(uuid) to authenticated;

-- Make the new RPCs / columns visible to PostgREST right away.
notify pgrst, 'reload schema';
