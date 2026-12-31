import type { SupabaseClient } from "@supabase/supabase-js";

import { parseMessageKind, parseReactions, toNullableInt, toInt } from "./query";
import type { ChatMessage } from "./types";

/**
 * Send the current session token to the Realtime socket before joining a
 * private channel. A cold start otherwise joins before auth reaches the
 * socket and gets rejected; the channel can still pick auth up later if this
 * fails, so errors are swallowed.
 */
export async function authenticateRealtime(supabase: SupabaseClient): Promise<void> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) await supabase.realtime.setAuth(session.access_token);
  } catch {
    // The channel can still subscribe and pick up auth later.
  }
}

/**
 * Remove any channel already registered for a topic. RealtimeClient.channel()
 * returns the existing channel for a topic (instead of a fresh one), so a
 * remount while an old subscription is still unsubscribing could otherwise
 * inherit stale listeners.
 */
export async function removeChannelsForTopic(
  supabase: SupabaseClient,
  topic: string,
): Promise<void> {
  const fullTopic = `realtime:${topic}`;
  const existing = supabase
    .getChannels()
    .filter((channel) => channel.topic === fullTopic || channel.topic === topic);
  await Promise.all(existing.map((channel) => supabase.removeChannel(channel)));
}

/** True when a Realtime broadcast payload is a non-null object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse an integer-like payload field (PostgREST/JSON may deliver strings). */
export function parseSeq(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return null;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Parse a full message payload produced by chat_message_payload() (Realtime
 * broadcasts and edit/delete RPC responses) into a ChatMessage. Returns null
 * for malformed payloads.
 */
export function mapPayloadMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  const id = optionalString(value.id);
  const conversationId = optionalString(value.conversation_id);
  const senderId = optionalString(value.sender_id);
  const seq = parseSeq(value.seq);
  const clientId = optionalString(value.client_id);
  const createdAt = optionalString(value.created_at);

  if (!id || !conversationId || !senderId || seq === null || !clientId || !createdAt) {
    return null;
  }

  return {
    id,
    conversation_id: conversationId,
    sender_id: senderId,
    sender_username: optionalString(value.sender_username) ?? undefined,
    sender_display_name: optionalString(value.sender_display_name) ?? undefined,
    sender_avatar_url: optionalString(value.sender_avatar_url),
    seq,
    kind: parseMessageKind(value.kind),
    body: typeof value.body === "string" ? value.body : "",
    e2ee_version: toInt(value.e2ee_version as number | string | null | undefined) === 1 ? 1 : 0,
    client_id: clientId,
    media_path: optionalString(value.media_path),
    media_mime: optionalString(value.media_mime),
    media_duration_ms: toNullableInt(value.media_duration_ms as number | string | null | undefined),
    media_width: toNullableInt(value.media_width as number | string | null | undefined),
    media_height: toNullableInt(value.media_height as number | string | null | undefined),
    reply_to_id: optionalString(value.reply_to_id),
    reply_body: optionalString(value.reply_body),
    reply_e2ee_version:
      toInt(value.reply_e2ee_version as number | string | null | undefined) === 1 ? 1 : 0,
    reply_kind: optionalString(value.reply_kind) ? parseMessageKind(value.reply_kind) : null,
    reply_sender_id: optionalString(value.reply_sender_id),
    reply_sender_name: optionalString(value.reply_sender_name),
    reply_deleted: Boolean(value.reply_deleted),
    edited_at: optionalString(value.edited_at),
    deleted_at: optionalString(value.deleted_at),
    created_at: createdAt,
    reactions: parseReactions(value.reactions),
  };
}

/** Read a numeric seq from a field whose SQL type might serialize as a string. */
export function parseForeignKey(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Small helper for parsing reaction event flags. */
export function parseBool(value: unknown): boolean {
  return value === true || value === "true";
}

/** Keep numeric conversion for bigint fields that arrive as strings. */
export function parseReactionSeq(value: unknown): number | null {
  return value === null || value === undefined ? null : toInt(value as number | string);
}
