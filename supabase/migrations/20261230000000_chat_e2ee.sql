-- =============================================================================
-- TakTorng - End-to-end encryption for 1:1 chat, Phase 1
--
-- Apply by pasting this whole file into the Supabase SQL Editor (project
-- hjfophaneotndhcubuag) and running it once after the direct-messages,
-- group-chats and web-push migrations. It is safe to re-run: tables/columns
-- use IF NOT EXISTS, constraints/triggers/policies are replaced in place, and
-- functions whose return shape changes are dropped and recreated.
--
-- Adds:
--   - chat_devices: public ECDH P-256 device keys (authenticated directory
--     read; RPC writes). Revoked devices stop receiving new envelopes.
--   - chat_key_backups: one encrypted private-key backup per account, wrapped
--     client-side with the account recovery key. Only the owner can read it.
--   - messages.e2ee_version (0 = legacy/plaintext, 1 = te2ee1 envelope),
--     conversations.last_message_encrypted.
--   - Relaxed body constraints for encrypted text (up to 60k ciphertext chars)
--     while keeping legacy plaintext limits and media rules unchanged.
--   - RPCs: enroll_chat_device, revoke_chat_device, save_chat_key_backup,
--     reset_chat_devices (plus updated edit_message/delete_message).
--   - Updated payload/RPC/trigger functions to carry e2ee versions, suppress
--     plaintext previews/quotes for encrypted rows, and send generic Web Push
--     payloads that never include message ciphertext or plaintext.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. E2EE tables
-- -----------------------------------------------------------------------------
create table if not exists public.chat_devices (
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_id uuid not null,
  label text not null default 'Browser',
  public_key_jwk jsonb not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,

  primary key (user_id, device_id)
);

alter table public.chat_devices
  drop constraint if exists chat_devices_label_check;
alter table public.chat_devices
  add constraint chat_devices_label_check
  check (char_length(btrim(label)) between 1 and 80);

alter table public.chat_devices
  drop constraint if exists chat_devices_public_key_check;
alter table public.chat_devices
  add constraint chat_devices_public_key_check
  check (
    public_key_jwk ? 'kty'
    and public_key_jwk->>'kty' = 'EC'
    and public_key_jwk->>'crv' = 'P-256'
    and coalesce(public_key_jwk->>'x', '') ~ '^[A-Za-z0-9_-]{40,64}$'
    and coalesce(public_key_jwk->>'y', '') ~ '^[A-Za-z0-9_-]{40,64}$'
    and not (public_key_jwk ? 'd')
  );

comment on table public.chat_devices is
  'Per-device ECDH P-256 public keys for Phase 1 1:1 chat E2EE. Authenticated users can read active keys plus their own revoked rows; writes go through RPCs.';

create table if not exists public.chat_key_backups (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  device_id uuid not null,
  kdf text not null default 'HKDF-SHA256',
  salt text not null,
  iv text not null,
  ct text not null,
  updated_at timestamptz not null default now(),

  constraint chat_key_backups_device_fk
    foreign key (user_id, device_id)
    references public.chat_devices (user_id, device_id)
    on delete cascade
);

alter table public.chat_key_backups
  drop constraint if exists chat_key_backups_kdf_check;
alter table public.chat_key_backups
  add constraint chat_key_backups_kdf_check
  check (kdf = 'HKDF-SHA256');

alter table public.chat_key_backups
  drop constraint if exists chat_key_backups_material_check;
alter table public.chat_key_backups
  add constraint chat_key_backups_material_check
  check (
    salt ~ '^[A-Za-z0-9_-]+$'
    and char_length(salt) between 16 and 200
    and iv ~ '^[A-Za-z0-9_-]+$'
    and char_length(iv) between 8 and 100
    and ct ~ '^[A-Za-z0-9_-]+$'
    and char_length(ct) between 32 and 20000
  );

comment on table public.chat_key_backups is
  'One client-encrypted private device-key backup per account, wrapped with the account recovery key (HKDF-SHA256 + AES-GCM). The server only stores ciphertext material.';

alter table public.chat_devices enable row level security;
alter table public.chat_key_backups enable row level security;

revoke all on table public.chat_devices from public, anon, authenticated;
revoke all on table public.chat_key_backups from public, anon, authenticated;

grant select on table public.chat_devices to authenticated;
grant select on table public.chat_key_backups to authenticated;

drop policy if exists "Authenticated users can read active chat devices" on public.chat_devices;
create policy "Authenticated users can read active chat devices"
  on public.chat_devices
  for select
  to authenticated
  using (
    revoked_at is null
    or user_id = (select auth.uid())
  );

drop policy if exists "Users can read their own chat key backup" on public.chat_key_backups;
create policy "Users can read their own chat key backup"
  on public.chat_key_backups
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 2. Device / backup RPCs
-- -----------------------------------------------------------------------------
create or replace function public.enroll_chat_device(
  p_device_id uuid,
  p_public_key_jwk jsonb,
  p_label text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_label text;
  v_jwk jsonb;
  v_revoked timestamptz;
  v_found boolean := false;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_device_id is null then
    raise exception 'Device id is required' using errcode = '22023';
  end if;
  if p_public_key_jwk is null or jsonb_typeof(p_public_key_jwk) <> 'object' then
    raise exception 'A valid public key is required' using errcode = '22023';
  end if;
  if p_public_key_jwk->>'kty' is distinct from 'EC'
     or p_public_key_jwk->>'crv' is distinct from 'P-256'
     or coalesce(p_public_key_jwk->>'x', '') !~ '^[A-Za-z0-9_-]{40,64}$'
     or coalesce(p_public_key_jwk->>'y', '') !~ '^[A-Za-z0-9_-]{40,64}$'
     or p_public_key_jwk ? 'd' then
    raise exception 'Public key must be an EC P-256 JWK without private material' using errcode = '22023';
  end if;

  v_jwk := jsonb_build_object(
    'kty', 'EC',
    'crv', 'P-256',
    'x', p_public_key_jwk->>'x',
    'y', p_public_key_jwk->>'y'
  );

  v_label := btrim(coalesce(p_label, ''));
  if v_label = '' then
    v_label := 'Browser';
  end if;
  if char_length(v_label) > 80 then
    raise exception 'Device label is too long' using errcode = '22023';
  end if;

  select d.revoked_at
    into v_revoked
  from public.chat_devices d
  where d.user_id = v_me
    and d.device_id = p_device_id
  for update;

  v_found := found;

  if v_found then
    if v_revoked is not null then
      raise exception 'Device was revoked' using errcode = '42501';
    end if;
    update public.chat_devices d
       set label = v_label,
           public_key_jwk = v_jwk,
           last_seen_at = now()
     where d.user_id = v_me
       and d.device_id = p_device_id;
  else
    insert into public.chat_devices (user_id, device_id, label, public_key_jwk)
    values (v_me, p_device_id, v_label, v_jwk);
  end if;
end;
$$;

comment on function public.enroll_chat_device(uuid, jsonb, text) is
  'Registers or refreshes the caller''s active device public key. Revoked device ids cannot be re-enrolled; the client must recover or reset with a fresh identity.';

revoke all on function public.enroll_chat_device(uuid, jsonb, text) from public, anon;
grant execute on function public.enroll_chat_device(uuid, jsonb, text) to authenticated;

create or replace function public.revoke_chat_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.chat_devices d
     set revoked_at = coalesce(d.revoked_at, now())
   where d.user_id = v_me
     and d.device_id = p_device_id;
end;
$$;

comment on function public.revoke_chat_device(uuid) is
  'Revokes one of the caller''s devices so future envelopes stop wrapping to it. Existing history is untouched.';

revoke all on function public.revoke_chat_device(uuid) from public, anon;
grant execute on function public.revoke_chat_device(uuid) to authenticated;

create or replace function public.save_chat_key_backup(
  p_device_id uuid,
  p_kdf text,
  p_salt text,
  p_iv text,
  p_ct text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_existing uuid;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.chat_devices d
    where d.user_id = v_me
      and d.device_id = p_device_id
      and d.revoked_at is null
  ) then
    raise exception 'Device is not active' using errcode = '42501';
  end if;
  if coalesce(p_kdf, '') <> 'HKDF-SHA256'
     or coalesce(p_salt, '') !~ '^[A-Za-z0-9_-]+$'
     or char_length(coalesce(p_salt, '')) not between 16 and 200
     or coalesce(p_iv, '') !~ '^[A-Za-z0-9_-]+$'
     or char_length(coalesce(p_iv, '')) not between 8 and 100
     or coalesce(p_ct, '') !~ '^[A-Za-z0-9_-]+$'
     or char_length(coalesce(p_ct, '')) not between 32 and 20000 then
    raise exception 'Invalid backup material' using errcode = '22023';
  end if;

  select b.device_id
    into v_existing
  from public.chat_key_backups b
  where b.user_id = v_me
  for update;

  if not found then
    insert into public.chat_key_backups (user_id, device_id, kdf, salt, iv, ct)
    values (v_me, p_device_id, p_kdf, p_salt, p_iv, p_ct);
    return true;
  end if;

  -- Never let a brand-new browser overwrite the account's existing backup
  -- before the user explicitly recovers or resets encryption.
  if v_existing = p_device_id then
    update public.chat_key_backups b
       set kdf = p_kdf,
           salt = p_salt,
           iv = p_iv,
           ct = p_ct,
           updated_at = now()
     where b.user_id = v_me;
    return true;
  end if;

  return false;
end;
$$;

comment on function public.save_chat_key_backup(uuid, text, text, text, text) is
  'Stores/refreshes the caller''s encrypted key backup for an active device. Returns false when another device already owns the account backup, protecting recovery codes from being overwritten by a newly enrolled browser.';

revoke all on function public.save_chat_key_backup(uuid, text, text, text, text) from public, anon;
grant execute on function public.save_chat_key_backup(uuid, text, text, text, text) to authenticated;

create or replace function public.reset_chat_devices()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.chat_devices d
     set revoked_at = coalesce(d.revoked_at, now())
   where d.user_id = v_me
     and d.revoked_at is null;

  delete from public.chat_key_backups b
  where b.user_id = v_me;
end;
$$;

comment on function public.reset_chat_devices() is
  'Revokes every active device for the caller and deletes the encrypted key backup. The client immediately enrolls a fresh device identity with a new recovery code.';

revoke all on function public.reset_chat_devices() from public, anon;
grant execute on function public.reset_chat_devices() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Message/conversation schema upgrades
-- -----------------------------------------------------------------------------
alter table public.messages
  add column if not exists e2ee_version smallint not null default 0;

alter table public.messages
  drop constraint if exists messages_e2ee_version_check;
alter table public.messages
  add constraint messages_e2ee_version_check
  check (e2ee_version in (0, 1));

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
      and e2ee_version = 0
      and char_length(body) between 1 and 4000
      and btrim(body) <> ''
    )
    or (
      deleted_at is null
      and e2ee_version = 1
      and kind = 'text'
      and char_length(body) between 15 and 60000
      and body ~ '^te2ee1[.][A-Za-z0-9_-]+$'
    )
    or (
      deleted_at is null
      and e2ee_version = 0
      and body = ''
      and kind in ('image', 'video', 'audio')
      and media_path is not null
    )
  );

comment on column public.messages.e2ee_version is
  '0 = legacy/plaintext row (or deleted/media row), 1 = body is a te2ee1 E2EE envelope. Only direct text messages can be encrypted in Phase 1.';

grant insert (
  conversation_id, sender_id, body, client_id, kind, reply_to_id,
  media_path, media_mime, media_duration_ms, media_width, media_height,
  e2ee_version
) on table public.messages to authenticated;

alter table public.conversations
  add column if not exists last_message_encrypted boolean not null default false;

comment on column public.conversations.last_message_encrypted is
  'True when the newest message is an E2EE envelope: last_message_preview is then NULL and clients decrypt the last message body instead.';

-- Only direct text rows may carry an E2EE envelope; group chats stay plaintext.
create or replace function public.validate_message_e2ee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.e2ee_version = 1 then
    if new.kind is distinct from 'text' then
      raise exception 'Only text messages can be encrypted' using errcode = '22023';
    end if;
    if new.deleted_at is null and not exists (
      select 1
      from public.conversations c
      where c.id = new.conversation_id
        and c.kind = 'direct'
    ) then
      raise exception 'Encrypted messages are only supported in direct chats' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.validate_message_e2ee() from public, anon, authenticated;

drop trigger if exists messages_validate_e2ee on public.messages;
create trigger messages_validate_e2ee
  before insert or update of e2ee_version, kind, conversation_id on public.messages
  for each row execute function public.validate_message_e2ee();

-- -----------------------------------------------------------------------------
-- 4. Updated payload / trigger helpers
-- -----------------------------------------------------------------------------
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
    'e2ee_version', m.e2ee_version,
    'client_id', m.client_id,
    'media_path', case when m.deleted_at is null then m.media_path else null end,
    'media_mime', case when m.deleted_at is null then m.media_mime else null end,
    'media_duration_ms', case when m.deleted_at is null then m.media_duration_ms else null end,
    'media_width', case when m.deleted_at is null then m.media_width else null end,
    'media_height', case when m.deleted_at is null then m.media_height else null end,
    'reply_to_id', m.reply_to_id,
    'reply_body', case
      when r.id is null or r.deleted_at is not null or r.e2ee_version <> 0 then null
      else left(r.body, 300)
    end,
    'reply_e2ee_version', coalesce(r.e2ee_version, 0),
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
    'preview', case
      when m.deleted_at is null and m.e2ee_version = 0 then left(btrim(m.body), 140)
      else ''
    end
  )
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  join public.profiles sp on sp.id = m.sender_id
  left join public.messages r on r.id = m.reply_to_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id;
$$;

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
  v_preview := case
    when new.e2ee_version = 0 then nullif(left(btrim(new.body), 200), '')
    else null
  end;

  update public.conversations c
     set last_message_at = new.created_at,
         last_message_seq = new.seq,
         last_message_preview = v_preview,
         last_message_sender_id = new.sender_id,
         last_message_kind = new.kind,
         last_message_encrypted = (new.e2ee_version = 1)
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
    select m.seq, m.created_at, m.sender_id, m.kind, m.body, m.e2ee_version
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
             last_message_preview = case
               when v_latest.e2ee_version = 0 then nullif(left(btrim(v_latest.body), 200), '')
               else null
             end,
             last_message_sender_id = v_latest.sender_id,
             last_message_kind = v_latest.kind,
             last_message_encrypted = (v_latest.e2ee_version = 1)
       where c.id = new.conversation_id;
    else
      update public.conversations c
         set last_message_seq = 0,
             last_message_preview = null,
             last_message_sender_id = null,
             last_message_kind = 'text',
             last_message_encrypted = false
       where c.id = new.conversation_id;
    end if;

    v_event := 'message_delete';
    v_change := 'delete';
  elsif new.deleted_at is null and new.body is distinct from old.body then
    update public.conversations c
       set last_message_preview = case
             when new.e2ee_version = 0 then nullif(left(btrim(new.body), 200), '')
             else null
           end,
           last_message_encrypted = (new.e2ee_version = 1)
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

-- -----------------------------------------------------------------------------
-- 5. Updated read/write RPCs
-- -----------------------------------------------------------------------------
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
  last_message_encrypted boolean,
  last_message_e2ee_body text,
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
    c.last_message_encrypted,
    (
      select lm.body
      from public.messages lm
      where lm.conversation_id = c.id
        and lm.seq = c.last_message_seq
        and lm.deleted_at is null
        and lm.e2ee_version = 1
      limit 1
    ) as last_message_e2ee_body,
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
  'Newest-activity-first keyset page (max 50) of the caller''s conversations with last-message summary, encrypted preview ciphertext (members only), member count and unread count. Security invoker; authenticated only.';

revoke all on function public.get_conversations(integer, timestamptz, uuid) from public, anon;
grant execute on function public.get_conversations(integer, timestamptz, uuid) to authenticated;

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
  e2ee_version smallint,
  client_id uuid,
  media_path text,
  media_mime text,
  media_duration_ms integer,
  media_width integer,
  media_height integer,
  reply_to_id uuid,
  reply_body text,
  reply_e2ee_version smallint,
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
    m.e2ee_version,
    m.client_id,
    m.media_path,
    m.media_mime,
    m.media_duration_ms,
    m.media_width,
    m.media_height,
    m.reply_to_id,
    case
      when r.id is null or r.deleted_at is not null or r.e2ee_version <> 0 then null
      else left(r.body, 300)
    end as reply_body,
    coalesce(r.e2ee_version, 0) as reply_e2ee_version,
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
  'Newest-first keyset page (max 50) of messages with sender profile, E2EE version, reply preview/version and reactions. Encrypted reply bodies are never exposed as plaintext. Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_messages(uuid, bigint, integer) from public, anon;
grant execute on function public.get_messages(uuid, bigint, integer) to authenticated;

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
  e2ee_version smallint,
  client_id uuid,
  media_path text,
  media_mime text,
  media_duration_ms integer,
  media_width integer,
  media_height integer,
  reply_to_id uuid,
  reply_body text,
  reply_e2ee_version smallint,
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
    m.e2ee_version,
    m.client_id,
    m.media_path,
    m.media_mime,
    m.media_duration_ms,
    m.media_width,
    m.media_height,
    m.reply_to_id,
    case
      when r.id is null or r.deleted_at is not null or r.e2ee_version <> 0 then null
      else left(r.body, 300)
    end as reply_body,
    coalesce(r.e2ee_version, 0) as reply_e2ee_version,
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
  'One message in the get_messages shape (with sender profile, E2EE version, reply preview/version and reactions). Security invoker; RLS limits rows to conversation members.';

revoke all on function public.get_chat_message(uuid) from public, anon;
grant execute on function public.get_chat_message(uuid) to authenticated;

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

  if v_msg.e2ee_version = 1 then
    if v_msg.kind <> 'text' or v_body = '' then
      raise exception 'Message cannot be empty' using errcode = '22023';
    end if;
    if char_length(v_body) not between 15 and 60000
       or v_body !~ '^te2ee1[.][A-Za-z0-9_-]+$' then
      raise exception 'Encrypted message format is invalid' using errcode = '22023';
    end if;
  else
    if v_msg.kind = 'text' and v_body = '' then
      raise exception 'Message cannot be empty' using errcode = '22023';
    end if;
    if char_length(v_body) > 4000 then
      raise exception 'Message is too long' using errcode = '22023';
    end if;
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
  'Edit the caller''s own non-deleted message body (media caption may be cleared, text may not). Encrypted rows must remain valid te2ee1 envelopes up to 60k chars; legacy plaintext rows keep the 4000-char limit. Security definer; sender check; trigger broadcasts the edit.';

revoke all on function public.edit_message(uuid, text) from public, anon;
grant execute on function public.edit_message(uuid, text) to authenticated;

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
         e2ee_version = 0,
         deleted_at = now()
   where m.id = p_message_id;

  return public.chat_message_payload(p_message_id);
end;
$$;

comment on function public.delete_message(uuid) is
  'Soft-delete the caller''s own message (clears content/reactions/E2EE marker, sets deleted_at). Security definer; sender check; trigger recomputes summary and broadcasts.';

revoke all on function public.delete_message(uuid) from public, anon;
grant execute on function public.delete_message(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Generic push previews for encrypted messages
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
        'message_body', case when new.e2ee_version = 1 then '' else coalesce(new.body, '') end,
        'message_encrypted', (new.e2ee_version = 1)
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
  'Trigger function: queues a Web Push dispatch for every other member of the conversation after a message insert. Encrypted rows send a generic message_encrypted flag and an empty body, never ciphertext or plaintext.';

revoke all on function public.notify_push_on_message() from public, anon, authenticated;

drop trigger if exists messages_push_notify on public.messages;
create trigger messages_push_notify
  after insert on public.messages
  for each row execute function public.notify_push_on_message();

-- Make the new tables/functions/columns visible to PostgREST right away.
notify pgrst, 'reload schema';
