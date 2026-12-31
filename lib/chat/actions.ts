import type { SupabaseClient } from "@supabase/supabase-js";

import { baseMime, uploadChatMedia } from "./media";
import { mapMessageRow, toInt, type MessageRow } from "./query";
import { mapPayloadMessage } from "./realtime";
import type { ChatMessage, ChatMessageKind } from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Return the direct conversation between the caller and another profile,
 * creating it (and both memberships) atomically if this is the first contact.
 * Validates the returned id so the caller can safely navigate to /chats/[id].
 */
export async function getOrCreateDm(
  supabase: SupabaseClient,
  otherUserId: string,
): Promise<string> {
  const { data, error } = await supabase.rpc("get_or_create_dm", {
    p_other_id: otherUserId,
  });
  if (error) throw error;

  const id = typeof data === "string" ? data : "";
  if (!UUID_RE.test(id)) throw new Error("Conversation was not created");
  return id;
}

/** Create a group chat with the caller as owner and open its thread. */
export async function createGroupChat(
  supabase: SupabaseClient,
  title: string,
  memberIds: string[],
): Promise<string> {
  const { data, error } = await supabase.rpc("create_group_chat", {
    p_title: title,
    p_member_ids: memberIds,
  });
  if (error) throw error;
  const id = typeof data === "string" ? data : "";
  if (!UUID_RE.test(id)) throw new Error("Group was not created");
  return id;
}

/** Rename a group (owner only). */
export async function updateGroupTitle(
  supabase: SupabaseClient,
  conversationId: string,
  title: string,
): Promise<void> {
  const { error } = await supabase.rpc("update_group_title", {
    p_conversation_id: conversationId,
    p_title: title,
  });
  if (error) throw error;
}

/** Add people to a group (owner only); returns how many were added. */
export async function addGroupMembers(
  supabase: SupabaseClient,
  conversationId: string,
  userIds: string[],
): Promise<number> {
  const { data, error } = await supabase.rpc("add_group_members", {
    p_conversation_id: conversationId,
    p_user_ids: userIds,
  });
  if (error) throw error;
  return toInt(data as number | string | null | undefined);
}

/** Remove another member from a group (owner only). */
export async function removeGroupMember(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
): Promise<void> {
  const { error } = await supabase.rpc("remove_group_member", {
    p_conversation_id: conversationId,
    p_user_id: userId,
  });
  if (error) throw error;
}

/** Leave a group (transfers ownership when the owner leaves). */
export async function leaveGroup(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<void> {
  const { error } = await supabase.rpc("leave_group", {
    p_conversation_id: conversationId,
  });
  if (error) throw error;
}

export interface SendMessageInput {
  conversationId: string;
  senderId: string;
  body: string;
  clientId: string;
  kind: ChatMessageKind;
  /** 1 when body is a te2ee1 envelope (direct text only; defaults to 0). */
  e2eeVersion?: number;
  replyToId?: string | null;
  mediaPath?: string | null;
  mediaMime?: string | null;
  mediaDurationMs?: number | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
}

/**
 * Insert one message as the signed-in sender and return it in the full
 * get_chat_message shape (with reply preview + reactions). `client_id` makes
 * optimistic retries idempotent: a duplicate (23505 on sender_id + client_id)
 * settles on the already-stored row. Media (if any) must be uploaded first.
 */
export async function sendMessage(
  supabase: SupabaseClient,
  input: SendMessageInput,
): Promise<ChatMessage> {
  const { error } = await supabase.from("messages").insert({
    conversation_id: input.conversationId,
    sender_id: input.senderId,
    body: input.body,
    e2ee_version: input.e2eeVersion === 1 ? 1 : 0,
    client_id: input.clientId,
    kind: input.kind,
    reply_to_id: input.replyToId ?? null,
    media_path: input.mediaPath ?? null,
    media_mime: input.mediaMime ?? null,
    media_duration_ms: input.mediaDurationMs ?? null,
    media_width: input.mediaWidth ?? null,
    media_height: input.mediaHeight ?? null,
  });

  let messageId: string | null = null;

  if (error) {
    if (error.code !== "23505") throw error;
    const { data: existing, error: existingError } = await supabase
      .from("messages")
      .select("id")
      .eq("sender_id", input.senderId)
      .eq("client_id", input.clientId)
      .maybeSingle();
    if (existingError) throw existingError;
    messageId = (existing as { id?: string } | null)?.id ?? null;
    if (!messageId) throw error;
  } else {
    const { data: inserted, error: fetchIdError } = await supabase
      .from("messages")
      .select("id")
      .eq("sender_id", input.senderId)
      .eq("client_id", input.clientId)
      .maybeSingle();
    if (fetchIdError) throw fetchIdError;
    messageId = (inserted as { id?: string } | null)?.id ?? null;
  }

  if (!messageId) throw new Error("Message was not saved");

  const { data: row, error: rowError } = await supabase.rpc("get_chat_message", {
    p_message_id: messageId,
  });
  if (rowError) throw rowError;
  const full = (Array.isArray(row) ? row[0] : row) as MessageRow | null | undefined;
  if (full) return mapMessageRow(full);

  // Fallback: settle from a minimal row shape (should not happen under normal RLS).
  const { data: minimal, error: minimalError } = await supabase
    .from("messages")
    .select(
      "id, conversation_id, sender_id, seq, kind, body, e2ee_version, client_id, media_path, media_mime, media_duration_ms, media_width, media_height, reply_to_id, edited_at, deleted_at, created_at",
    )
    .eq("id", messageId)
    .maybeSingle();
  if (minimalError) throw minimalError;
  if (!minimal) throw new Error("Message was not saved");
  return mapMessageRow({
    ...(minimal as unknown as MessageRow),
    reply_body: null,
    reply_e2ee_version: 0,
    reply_kind: null,
    reply_sender_id: null,
    reply_sender_name: null,
    reply_deleted: false,
    reactions: [],
  });
}

/**
 * Upload one local media attachment (if not already uploaded) and insert the
 * message. Upload uses a deterministic path derived from client_id so retries
 * overwrite the same object; insert is then idempotent through client_id.
 */
export async function sendMediaMessage(
  supabase: SupabaseClient,
  input: SendMessageInput & {
    mediaFile: File;
    mediaPath: string;
    mediaMime: string;
  },
): Promise<ChatMessage> {
  await uploadChatMedia(supabase, input.mediaPath, input.mediaFile);
  return sendMessage(supabase, {
    ...input,
    kind: input.kind === "text" ? "image" : input.kind,
    mediaPath: input.mediaPath,
    mediaMime: baseMime(input.mediaMime),
  });
}

function parsePayloadResponse(data: unknown): ChatMessage {
  const message = mapPayloadMessage(data);
  if (!message) throw new Error("Unexpected message response");
  return message;
}

/** Edit the body/caption of one of my messages. Returns the updated server row. */
export async function editMessage(
  supabase: SupabaseClient,
  messageId: string,
  body: string,
): Promise<ChatMessage> {
  const { data, error } = await supabase.rpc("edit_message", {
    p_message_id: messageId,
    p_body: body,
  });
  if (error) throw error;
  return parsePayloadResponse(data);
}

/** Soft-delete one of my messages. Returns the tombstone server row. */
export async function deleteMessage(
  supabase: SupabaseClient,
  messageId: string,
): Promise<ChatMessage> {
  const { data, error } = await supabase.rpc("delete_message", {
    p_message_id: messageId,
  });
  if (error) throw error;
  return parsePayloadResponse(data);
}

/**
 * Toggle my reaction on a message. Returns the new emoji, or null when the
 * reaction was removed. The database trigger broadcasts the same delta.
 */
export async function toggleMessageReaction(
  supabase: SupabaseClient,
  messageId: string,
  emoji: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("toggle_message_reaction", {
    p_message_id: messageId,
    p_emoji: emoji,
  });
  if (error) throw error;
  if (data === null || data === undefined) return null;
  return typeof data === "string" && data !== "" ? data : null;
}

/**
 * Advance the caller's read cursor to p_lastSeq (the RPC clamps it to the
 * newest message and never moves it backwards). Returns the stored cursor.
 */
export async function markConversationRead(
  supabase: SupabaseClient,
  conversationId: string,
  lastSeq: number,
): Promise<number> {
  const { data, error } = await supabase.rpc("mark_conversation_read", {
    p_conversation_id: conversationId,
    p_last_seq: lastSeq,
  });
  if (error) throw error;
  return toInt(data as number | string | null | undefined);
}
