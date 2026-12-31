/** Shapes returned by the chat data layer and used by the chat UI. */

export type ChatMessageKind = "text" | "image" | "video" | "audio";

export type ConversationKind = "direct" | "group";

export type GroupRole = "owner" | "member";

/** One member of a conversation (group info + per-member read cursors). */
export interface ChatMember {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  role: GroupRole;
  joined_at: string;
  last_read_seq: number;
}

/** One row in the Chats tab: direct peer or group title, last-message summary and my unread count. */
export interface ConversationSummary {
  conversation_id: string;
  kind: ConversationKind;
  title: string | null;
  avatar_url: string | null;
  other_user_id: string;
  other_username: string;
  other_display_name: string;
  other_avatar_url: string | null;
  last_message_at: string;
  last_message_seq: number;
  last_message_preview: string | null;
  last_message_sender_id: string | null;
  last_message_sender_name: string | null;
  last_message_kind: ChatMessageKind;
  /** True when the newest message is an E2EE envelope (preview is decrypted client-side). */
  last_message_encrypted: boolean;
  /** Raw te2ee1 envelope of the newest message for members; null otherwise. */
  last_message_e2ee_body: string | null;
  unread_count: number;
  member_count: number;
}

export interface ConversationsPage {
  conversations: ConversationSummary[];
  hasMore: boolean;
}

/** Keyset cursor for older chat-list rows. */
export interface ConversationCursor {
  last_message_at: string;
  id: string;
}

/** One reaction returned with a message. */
export interface ChatReaction {
  user_id: string;
  emoji: string;
}

/** A persisted message returned by get_messages / get_chat_message RPCS. */
export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_username?: string;
  sender_display_name?: string;
  sender_avatar_url?: string | null;
  seq: number;
  kind: ChatMessageKind;
  body: string;
  /** 0 = legacy/plaintext row, 1 = te2ee1 encrypted envelope (before client decryption). */
  e2ee_version: number;
  /** Raw te2ee1 body retained after client decryption so locked rows can be retried. */
  e2ee_ciphertext?: string | null;
  /** Client-only: encrypted row that could not be decrypted with this device's key. */
  e2ee_locked?: boolean;
  client_id: string;
  media_path: string | null;
  media_mime: string | null;
  media_duration_ms: number | null;
  media_width: number | null;
  media_height: number | null;
  reply_to_id: string | null;
  reply_body: string | null;
  /** 1 when the replied-to message is encrypted (quote resolved client-side). */
  reply_e2ee_version: number;
  reply_kind: ChatMessageKind | null;
  reply_sender_id: string | null;
  reply_sender_name: string | null;
  reply_deleted: boolean;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  reactions: ChatReaction[];
}

export interface MessagesPage {
  /** Newest first, as returned by the RPC. */
  messages: ChatMessage[];
  hasMore: boolean;
}

/** Header data for a thread (direct peer, or group title/role + all-read cursor). */
export interface ConversationHeader {
  conversation_id: string;
  kind: ConversationKind;
  title: string | null;
  avatar_url: string | null;
  other_user_id: string;
  other_username: string;
  other_display_name: string;
  other_avatar_url: string | null;
  other_last_read_seq: number;
  member_count: number;
  my_role: GroupRole;
}

/**
 * Client-side message row. Persisted messages carry a server `seq` and `id`;
 * optimistic rows have `seq: null` until the insert is acknowledged and keep
 * their local file/preview URL so retries and bubbles never flash.
 */
export interface LocalMessage {
  /** Stable React key: `c:<client_id>` for mine, `s:<id>` for the other side. */
  key: string;
  id: string | null;
  conversation_id: string;
  sender_id: string;
  sender_username?: string;
  sender_display_name?: string;
  sender_avatar_url?: string | null;
  seq: number | null;
  kind: ChatMessageKind;
  /** Display body: decrypted text for E2EE rows, legacy plaintext otherwise. */
  body: string;
  e2ee_version: number;
  e2ee_ciphertext: string | null;
  e2ee_locked: boolean;
  client_id: string;
  media_path: string | null;
  media_mime: string | null;
  media_duration_ms: number | null;
  media_width: number | null;
  media_height: number | null;
  reply_to_id: string | null;
  reply_body: string | null;
  reply_e2ee_version: number;
  reply_kind: ChatMessageKind | null;
  reply_sender_id: string | null;
  reply_sender_name: string | null;
  reply_deleted: boolean;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  reactions: ChatReaction[];
  status: "pending" | "sent" | "failed";
  /** Insertion order for pending/failed rows that have no server seq yet. */
  local_order: number;
  /** Object URL for an optimistic/persisted-in-session media bubble. */
  local_media_url?: string | null;
  /** The picked file kept on failed media rows so retry can re-upload it. */
  local_media_file?: File | null;
}

/** Realtime broadcast payloads sent by database triggers. */
export interface ChatUserTopicRead {
  conversation_id: string;
  user_id: string;
  last_read_seq: number | string;
  last_read_at: string | null;
  for_user_id: string;
}

export interface ChatConversationTopicRead {
  conversation_id: string;
  user_id: string;
  last_read_seq: number | string;
  last_read_at: string | null;
}

export interface ChatReactionEvent {
  conversation_id: string;
  message_id: string;
  message_seq: number | null;
  user_id: string;
  emoji: string;
  removed: boolean;
}

/** Sender summary shown in the in-app chat alert / browser notification. */
export interface ChatAlertSender {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

/** Event delivered to Chats tab / alert / thread subscribers from the chat provider. */
export interface ChatRealtimeEvent {
  /** "ready" fires on every (re)subscribe so listeners can catch up on gap messages. */
  kind: "message" | "read" | "update" | "ready";
  conversation_id?: string;
  conversation_kind?: ConversationKind;
  conversation_title?: string | null;
  sender_id?: string;
  user_id?: string;
  message_id?: string;
  seq?: number;
  /** Present on new-message events (parsed from the database broadcast). */
  message?: ChatMessage;
  preview?: string;
  sender?: ChatAlertSender;
}
