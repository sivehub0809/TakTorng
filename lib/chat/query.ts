import type { SupabaseClient } from "@supabase/supabase-js";

import { CHAT_MESSAGES_PAGE_SIZE, CHATS_PAGE_SIZE } from "./constants";
import type {
  ChatMember,
  ChatMessage,
  ChatMessageKind,
  ChatReaction,
  ConversationCursor,
  ConversationHeader,
  ConversationSummary,
  ConversationsPage,
  MessagesPage,
} from "./types";

export interface ConversationRow {
  conversation_id: string;
  kind: string | null;
  title: string | null;
  avatar_url: string | null;
  other_user_id: string | null;
  other_username: string | null;
  other_display_name: string | null;
  other_avatar_url: string | null;
  last_message_at: string;
  last_message_seq: number | string | null;
  last_message_preview: string | null;
  last_message_sender_id: string | null;
  last_message_sender_name: string | null;
  last_message_kind: string | null;
  last_message_encrypted?: boolean | null;
  last_message_e2ee_body?: string | null;
  unread_count: number | string | null;
  member_count: number | string | null;
}

interface HeaderRow {
  conversation_id: string;
  kind: string | null;
  title: string | null;
  avatar_url: string | null;
  other_user_id: string | null;
  other_username: string | null;
  other_display_name: string | null;
  other_avatar_url: string | null;
  other_last_read_seq: number | string | null;
  member_count: number | string | null;
  my_role: string | null;
}

interface MemberRow {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: string | null;
  joined_at: string;
  last_read_seq: number | string | null;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_username?: string | null;
  sender_display_name?: string | null;
  sender_avatar_url?: string | null;
  seq: number | string;
  kind: string | null;
  body: string | null;
  e2ee_version?: number | string | null;
  client_id: string;
  media_path: string | null;
  media_mime: string | null;
  media_duration_ms: number | string | null;
  media_width: number | string | null;
  media_height: number | string | null;
  reply_to_id: string | null;
  reply_body: string | null;
  reply_e2ee_version?: number | string | null;
  reply_kind: string | null;
  reply_sender_id: string | null;
  reply_sender_name: string | null;
  reply_deleted: boolean | null;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  reactions: unknown;
}

export function toInt(value: number | string | null | undefined): number {
  const parsed = typeof value === "string" ? Number(value) : (value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

export function toNullableInt(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function toCount(value: number | string | null | undefined): number {
  const parsed = toInt(value);
  return parsed > 0 ? parsed : 0;
}

function toScalarCount(data: unknown): number {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    const first = Object.values(record)[0] as number | string | null | undefined;
    return toCount(first);
  }
  return toCount(data as number | string | null | undefined);
}

export function parseMessageKind(value: unknown): ChatMessageKind {
  return value === "image" || value === "video" || value === "audio" ? value : "text";
}

export function parseReactions(value: unknown): ChatReaction[] {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const reactions: ChatReaction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.user_id === "string" && typeof entry.emoji === "string" && entry.emoji) {
      reactions.push({ user_id: entry.user_id, emoji: entry.emoji });
    }
  }
  return reactions;
}

export function mapMessageRow(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    sender_id: row.sender_id,
    sender_username: row.sender_username ?? undefined,
    sender_display_name: row.sender_display_name ?? undefined,
    sender_avatar_url: row.sender_avatar_url ?? null,
    seq: toInt(row.seq),
    kind: parseMessageKind(row.kind),
    body: row.body ?? "",
    e2ee_version: toInt(row.e2ee_version) === 1 ? 1 : 0,
    client_id: row.client_id,
    media_path: row.media_path,
    media_mime: row.media_mime,
    media_duration_ms: toNullableInt(row.media_duration_ms),
    media_width: toNullableInt(row.media_width),
    media_height: toNullableInt(row.media_height),
    reply_to_id: row.reply_to_id,
    reply_body: row.reply_body,
    reply_e2ee_version: toInt(row.reply_e2ee_version) === 1 ? 1 : 0,
    reply_kind: row.reply_kind ? parseMessageKind(row.reply_kind) : null,
    reply_sender_id: row.reply_sender_id,
    reply_sender_name: row.reply_sender_name,
    reply_deleted: Boolean(row.reply_deleted),
    edited_at: row.edited_at,
    deleted_at: row.deleted_at,
    created_at: row.created_at,
    reactions: parseReactions(row.reactions),
  };
}

function mapConversationRow(row: ConversationRow): ConversationSummary {
  return {
    conversation_id: row.conversation_id,
    kind: row.kind === "group" ? "group" : "direct",
    title: row.title,
    avatar_url: row.avatar_url,
    other_user_id: row.other_user_id ?? "",
    other_username: row.other_username ?? "",
    other_display_name: row.other_display_name ?? "",
    other_avatar_url: row.other_avatar_url,
    last_message_at: row.last_message_at,
    last_message_seq: toCount(row.last_message_seq),
    last_message_preview: row.last_message_preview,
    last_message_sender_id: row.last_message_sender_id,
    last_message_sender_name: row.last_message_sender_name,
    last_message_kind: parseMessageKind(row.last_message_kind),
    last_message_encrypted: Boolean(row.last_message_encrypted),
    last_message_e2ee_body:
      typeof row.last_message_e2ee_body === "string" && row.last_message_e2ee_body
        ? row.last_message_e2ee_body
        : null,
    unread_count: toCount(row.unread_count),
    member_count: toCount(row.member_count) || 1,
  };
}

/**
 * One newest-activity-first page of the caller's conversations via the
 * get_conversations RPC. Requests one extra row to detect whether another page
 * exists; the (last_message_at, id) keyset cursor prevents skipped rows when
 * two conversations share a timestamp.
 */
export async function fetchConversationsPage(
  supabase: SupabaseClient,
  before: ConversationCursor | null,
): Promise<ConversationsPage> {
  const { data, error } = await supabase.rpc("get_conversations", {
    p_limit: CHATS_PAGE_SIZE + 1,
    p_before_last_message_at: before?.last_message_at ?? null,
    p_before_id: before?.id ?? null,
  });
  if (error) throw error;

  const rows = ((data ?? []) as ConversationRow[]).slice(0, CHATS_PAGE_SIZE + 1);
  const hasMore = rows.length > CHATS_PAGE_SIZE;
  const conversations = rows.slice(0, CHATS_PAGE_SIZE).map(mapConversationRow);

  return { conversations, hasMore };
}

/**
 * Header row for a thread (other member's profile and read cursor). Returns
 * null when the conversation does not exist or the caller is not a member, so
 * the route can render its not-found screen.
 */
export async function fetchConversationHeader(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ConversationHeader | null> {
  const { data, error } = await supabase.rpc("get_conversation", {
    p_conversation_id: conversationId,
  });
  if (error) throw error;

  const row = (Array.isArray(data) ? data[0] : data) as HeaderRow | null | undefined;
  if (!row?.conversation_id) return null;

  return {
    conversation_id: row.conversation_id,
    kind: row.kind === "group" ? "group" : "direct",
    title: row.title,
    avatar_url: row.avatar_url,
    other_user_id: row.other_user_id ?? "",
    other_username: row.other_username ?? "",
    other_display_name: row.other_display_name ?? "",
    other_avatar_url: row.other_avatar_url,
    other_last_read_seq: toCount(row.other_last_read_seq),
    member_count: toCount(row.member_count) || 1,
    my_role: row.my_role === "owner" ? "owner" : "member",
  };
}

/** Members of a conversation (group info + per-member read cursors). */
export async function fetchConversationMembers(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ChatMember[]> {
  const { data, error } = await supabase.rpc("get_conversation_members", {
    p_conversation_id: conversationId,
  });
  if (error) throw error;

  return ((data ?? []) as MemberRow[]).map((row) => ({
    user_id: row.user_id,
    username: row.username ?? "",
    display_name: row.display_name ?? row.username ?? "",
    avatar_url: row.avatar_url,
    role: row.role === "owner" ? "owner" : "member",
    joined_at: row.joined_at,
    last_read_seq: toCount(row.last_read_seq),
  }));
}

/**
 * One page of messages for a thread, newest first (the UI reverses the first
 * page to oldest-first). Keyset by seq with p_before_seq = null for the newest
 * page. RLS returns no rows for non-members.
 */
export async function fetchMessagesPage(
  supabase: SupabaseClient,
  conversationId: string,
  beforeSeq: number | null,
): Promise<MessagesPage> {
  const { data, error } = await supabase.rpc("get_messages", {
    p_conversation_id: conversationId,
    p_before_seq: beforeSeq,
    p_limit: CHAT_MESSAGES_PAGE_SIZE + 1,
  });
  if (error) throw error;

  const rows = ((data ?? []) as MessageRow[]).slice(0, CHAT_MESSAGES_PAGE_SIZE + 1);
  const hasMore = rows.length > CHAT_MESSAGES_PAGE_SIZE;
  const messages = rows.slice(0, CHAT_MESSAGES_PAGE_SIZE).map(mapMessageRow);

  return { messages, hasMore };
}

/** Fetch one message in the full get_messages shape (used after send/duplicate). */
export async function fetchChatMessage(
  supabase: SupabaseClient,
  messageId: string,
): Promise<ChatMessage> {
  const { data, error } = await supabase.rpc("get_chat_message", {
    p_message_id: messageId,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as MessageRow | null | undefined;
  if (!row) throw new Error("Message was not found");
  return mapMessageRow(row);
}

/** Total unread incoming messages for the signed-in caller (tab badge). */
export async function fetchUnreadMessageCount(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase.rpc("get_unread_message_count");
  if (error) throw error;
  return toScalarCount(data);
}
