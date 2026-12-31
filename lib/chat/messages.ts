import { isEncryptedBody } from "@/lib/e2ee/crypto";
import { t } from "@/lib/i18n";

import type { ChatMessage, LocalMessage } from "./types";

/**
 * Stable client key for a persisted message. My own rows are keyed by
 * client_id so an optimistic bubble, its insert response and the database
 * broadcast all resolve to the same row; the other member's rows key by id.
 */
export function localKeyFor(
  message: Pick<ChatMessage, "id" | "sender_id" | "client_id">,
  meId: string,
): string {
  return message.sender_id === meId ? `c:${message.client_id}` : `s:${message.id}`;
}

export function toLocalMessage(message: ChatMessage, meId: string): LocalMessage {
  // A raw te2ee1 envelope must never be rendered as message text. It stays
  // masked behind the locked indicator (with its ciphertext retained) until the
  // thread's decrypt pass replaces the body with plaintext.
  const rawEnvelope = message.e2ee_version === 1 && isEncryptedBody(message.body);
  const ciphertext =
    message.e2ee_ciphertext ?? (isEncryptedBody(message.body) ? message.body : null);
  const locked = message.e2ee_locked ?? rawEnvelope;
  return {
    key: localKeyFor(message, meId),
    id: message.id,
    conversation_id: message.conversation_id,
    sender_id: message.sender_id,
    sender_username: message.sender_username,
    sender_display_name: message.sender_display_name,
    sender_avatar_url: message.sender_avatar_url,
    seq: message.seq,
    kind: message.kind,
    body: rawEnvelope ? "" : message.body,
    e2ee_version: message.e2ee_version,
    e2ee_ciphertext: ciphertext,
    e2ee_locked: locked,
    client_id: message.client_id,
    media_path: message.media_path,
    media_mime: message.media_mime,
    media_duration_ms: message.media_duration_ms,
    media_width: message.media_width,
    media_height: message.media_height,
    reply_to_id: message.reply_to_id,
    reply_body: message.reply_body,
    reply_e2ee_version: message.reply_e2ee_version,
    reply_kind: message.reply_kind,
    reply_sender_id: message.reply_sender_id,
    reply_sender_name: message.reply_sender_name,
    reply_deleted: message.reply_deleted,
    edited_at: message.edited_at,
    deleted_at: message.deleted_at,
    created_at: message.created_at,
    reactions: message.reactions,
    status: "sent",
    local_order: 0,
  };
}

/**
 * Server-ordered persisted rows (ascending seq) first, then optimistic rows
 * (pending / failed) in the order they were composed.
 */
export function sortLocalMessages(list: LocalMessage[]): LocalMessage[] {
  return list.slice().sort((a, b) => {
    if (a.seq !== null && b.seq !== null) return a.seq - b.seq;
    if (a.seq !== null) return -1;
    if (b.seq !== null) return 1;
    return a.local_order - b.local_order;
  });
}

/**
 * Merge one persisted message into the local list. If it matches an
 * optimistic (or already persisted) row it settles that row in place while
 * keeping the session's local media preview/file when the server row has no
 * new content; otherwise it is inserted in seq order.
 */
export function upsertServerMessage(
  list: LocalMessage[],
  message: ChatMessage,
  meId: string,
): LocalMessage[] {
  const key = localKeyFor(message, meId);
  let found = false;
  const next = list.map((row) => {
    if (row.key === key || (row.id !== null && row.id === message.id)) {
      found = true;
      const keepsLocalMedia = row.local_media_url && message.media_path;
      return {
        ...row,
        key,
        id: message.id,
        conversation_id: message.conversation_id,
        sender_id: message.sender_id,
        sender_username: message.sender_username ?? row.sender_username,
        sender_display_name: message.sender_display_name ?? row.sender_display_name,
        sender_avatar_url: message.sender_avatar_url ?? row.sender_avatar_url,
        seq: message.seq,
        kind: message.kind,
        body: message.e2ee_version === 1 && isEncryptedBody(message.body) ? "" : message.body,
        e2ee_version: message.e2ee_version,
        e2ee_ciphertext:
          message.e2ee_ciphertext ?? (isEncryptedBody(message.body) ? message.body : null),
        e2ee_locked:
          message.e2ee_locked ??
          (message.e2ee_version === 1 && isEncryptedBody(message.body)),
        client_id: message.client_id,
        media_path: message.media_path,
        media_mime: message.media_mime,
        media_duration_ms: message.media_duration_ms,
        media_width: message.media_width,
        media_height: message.media_height,
        reply_to_id: message.reply_to_id,
        reply_body: message.reply_body,
        reply_e2ee_version: message.reply_e2ee_version,
        reply_kind: message.reply_kind,
        reply_sender_id: message.reply_sender_id,
        reply_sender_name: message.reply_sender_name,
        reply_deleted: message.reply_deleted,
        edited_at: message.edited_at,
        deleted_at: message.deleted_at,
        created_at: message.created_at,
        reactions: message.reactions,
        status: "sent" as const,
        local_media_url: keepsLocalMedia ? row.local_media_url : row.local_media_url ?? null,
        local_media_file: keepsLocalMedia ? row.local_media_file ?? null : null,
      };
    }
    return row;
  });
  if (!found) {
    next.push(toLocalMessage(message, meId));
  }
  return sortLocalMessages(next);
}

export function mergeServerMessages(
  list: LocalMessage[],
  messages: ChatMessage[],
  meId: string,
): LocalMessage[] {
  return messages.reduce((acc, message) => upsertServerMessage(acc, message, meId), list);
}

/** True when the persisted list already contains this exact message id. */
export function hasServerMessage(list: LocalMessage[], message: ChatMessage, meId: string): boolean {
  const key = localKeyFor(message, meId);
  return list.some((row) => row.key === key || row.id === message.id);
}

/** Apply one reaction delta (single user) to a message's reaction list, idempotently. */
export function applyReactionDelta(
  reactions: LocalMessage["reactions"],
  payload: { user_id: string; emoji: string; removed: boolean },
): LocalMessage["reactions"] {
  const filtered = reactions.filter((reaction) => reaction.user_id !== payload.user_id);
  if (payload.removed) return filtered;
  return [...filtered, { user_id: payload.user_id, emoji: payload.emoji }];
}

/**
 * Calendar date of an instant in a specific IANA timezone (or the runtime's
 * local timezone when omitted). Passing "UTC" lets SSR and the hydration
 * render agree regardless of where the server or browser is located.
 */
function wallDateParts(date: Date, timeZone?: string): { year: number; month: number; day: number } {
  if (!timeZone) {
    return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: pick("year"), month: pick("month") - 1, day: pick("day") };
}

/** Day key in the viewer's local timezone (or the given timezone), used for date separators. */
export function dayKey(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = wallDateParts(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Short day label: "Today", "Yesterday", "Mar 5" or "Mar 5, 2025". */
export function formatDayLabel(
  iso: string,
  nowMs: number,
  todayLabel: string,
  yesterdayLabel: string,
  timeZone?: string,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date(nowMs);
  const thenParts = wallDateParts(date, timeZone);
  const nowParts = wallDateParts(now, timeZone);

  const startOfDay = (parts: { year: number; month: number; day: number }) =>
    Date.UTC(parts.year, parts.month, parts.day);
  const dayDiff = Math.round((startOfDay(nowParts) - startOfDay(thenParts)) / 86_400_000);
  if (dayDiff === 0) return todayLabel;
  if (dayDiff === 1) return yesterdayLabel;

  const sameYear = thenParts.year === nowParts.year;
  return date.toLocaleDateString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Wall-clock time for a message bubble ("9:41 PM") in the viewer's local timezone (or the given one). */
export function formatMessageTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(Number.isFinite(ms) ? ms / 1000 : 0));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Single-line preview text (collapses newlines/runs of spaces from persisted bodies). */
export function singleLinePreview(preview: string | null): string {
  if (!preview) return "";
  return preview.replace(/\s+/g, " ").trim();
}

/** Localized fallback label for a message kind (used when there is no caption). */
export function kindLabel(kind: ChatMessage["kind"]): string {
  if (kind === "image") return t("chat.previewImage");
  if (kind === "video") return t("chat.previewVideo");
  if (kind === "audio") return t("chat.previewAudio");
  return "";
}

/** One-line preview for a chat-list row, reply quote or alert: caption/body or a kind label. */
export function messagePreviewText(kind: ChatMessage["kind"], body: string | null): string {
  const preview = singleLinePreview(body);
  return preview || kindLabel(kind);
}
