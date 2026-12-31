import { t, type MessageKey } from "@/lib/i18n";

/**
 * Pure helpers for the push dispatch route: validate the event queued by the
 * database trigger and compose the notification payload shown on devices.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_KINDS = new Set(["text", "image", "video", "audio"]);
const NOTIFICATION_TYPES = new Set(["like", "comment", "reply", "follow", "repost"]);

export interface ChatPushEvent {
  type: "chat_message";
  recipientIds: string[];
  messageId: string;
  conversationId: string;
  conversationKind: "direct" | "group";
  conversationTitle: string;
  senderName: string;
  messageKind: "text" | "image" | "video" | "audio";
  messageBody: string;
  /** True for E2EE rows: never include ciphertext or plaintext, use generic copy. */
  messageEncrypted: boolean;
}

export interface FeedPushEvent {
  type: "feed_notification";
  recipientIds: string[];
  notificationId: string;
  actorName: string;
  actorUsername: string;
  notificationType: "like" | "comment" | "reply" | "follow" | "repost";
  postId: string | null;
  postBody: string;
  postMediaKind: string;
  commentBody: string;
}

export type PushEvent = ChatPushEvent | FeedPushEvent;

export interface ComposedPushNotification {
  title: string;
  body: string;
  url: string;
  tag: string;
  data: {
    url: string;
    kind: "chat" | "feed";
    messageId?: string;
    notificationId?: string;
  };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function parseRecipientIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const item of value) {
    if (!isUuid(item)) return null;
    ids.add(item);
  }
  if (ids.size === 0 || ids.size > 500) return null;
  return Array.from(ids);
}

/** Validate the JSON body posted by the database; null means reject with 400. */
export function parsePushEvent(input: unknown): PushEvent | null {
  if (!isRecord(input)) return null;
  const recipientIds = parseRecipientIds(input.recipient_ids);
  if (!recipientIds) return null;

  if (input.type === "chat_message") {
    if (!isUuid(input.message_id) || !isUuid(input.conversation_id)) return null;
    const conversationKind = input.conversation_kind === "group" ? "group" : "direct";
    const messageKind =
      typeof input.message_kind === "string" && MESSAGE_KINDS.has(input.message_kind)
        ? (input.message_kind as ChatPushEvent["messageKind"])
        : "text";
    return {
      type: "chat_message",
      recipientIds,
      messageId: input.message_id,
      conversationId: input.conversation_id,
      conversationKind,
      conversationTitle: asString(input.conversation_title, 200),
      senderName: asString(input.sender_name, 100),
      messageKind,
      messageBody: input.message_encrypted === true ? "" : asString(input.message_body, 1000),
      messageEncrypted: input.message_encrypted === true,
    };
  }

  if (input.type === "feed_notification") {
    if (!isUuid(input.notification_id)) return null;
    if (typeof input.notification_type !== "string" || !NOTIFICATION_TYPES.has(input.notification_type)) {
      return null;
    }
    return {
      type: "feed_notification",
      recipientIds,
      notificationId: input.notification_id,
      actorName: asString(input.actor_name, 100),
      actorUsername: asString(input.actor_username, 40),
      notificationType: input.notification_type as FeedPushEvent["notificationType"],
      postId: isUuid(input.post_id) ? input.post_id : null,
      postBody: asString(input.post_body, 1000),
      postMediaKind: asString(input.post_media_kind, 20),
      commentBody: asString(input.comment_body, 1000),
    };
  }

  return null;
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength).trimEnd();
}

function chatPreview(kind: ChatPushEvent["messageKind"], body: string): string {
  const text = singleLine(body);
  if (text) return truncate(text, 160);
  if (kind === "image") return t("chat.previewImage");
  if (kind === "video") return t("chat.previewVideo");
  if (kind === "audio") return t("chat.previewAudio");
  return t("push.newMessage");
}

const FEED_ACTION_KEYS: Record<FeedPushEvent["notificationType"], MessageKey> = {
  like: "notifications.likeAction",
  comment: "notifications.commentAction",
  reply: "notifications.replyAction",
  follow: "notifications.followAction",
  repost: "notifications.repostAction",
};

function feedPreview(event: FeedPushEvent): string {
  if (event.notificationType === "follow") return "";
  if (event.notificationType === "comment" || event.notificationType === "reply") {
    const comment = singleLine(event.commentBody);
    if (comment) return truncate(comment, 140);
  }
  const post = singleLine(event.postBody);
  if (post) return truncate(post, 140);
  if (event.postMediaKind === "video") return t("notifications.videoPreview");
  if (event.postMediaKind === "image") return t("notifications.photoPreview");
  return t("notifications.postPreview");
}

export function composePushNotification(event: PushEvent): ComposedPushNotification {
  if (event.type === "chat_message") {
    const preview = event.messageEncrypted
      ? t("push.encryptedMessage")
      : chatPreview(event.messageKind, event.messageBody);
    const sender = singleLine(event.senderName) || t("chat.someone");
    const isGroup = event.conversationKind === "group";
    const title = isGroup
      ? truncate(singleLine(event.conversationTitle) || t("chat.groupFallbackName"), 100)
      : truncate(sender, 100);
    const body = truncate(
      isGroup ? t("chat.groupAlertPreview", { sender, preview }) : preview,
      200,
    );
    const url = `/chats/${event.conversationId}`;
    return {
      title,
      body,
      url,
      tag: `chat-${event.conversationId}`,
      data: { url, kind: "chat", messageId: event.messageId },
    };
  }

  const action = t(FEED_ACTION_KEYS[event.notificationType]);
  const preview = feedPreview(event);
  const body = truncate(preview ? t("push.feedWithPreview", { action, preview }) : action, 200);
  const title = truncate(singleLine(event.actorName) || t("app.name"), 100);
  const url =
    event.notificationType === "follow"
      ? event.actorUsername
        ? `/u/${encodeURIComponent(event.actorUsername)}`
        : "/notifications"
      : event.postId
        ? `/p/${event.postId}`
        : "/notifications";
  return {
    title,
    body,
    url,
    tag: `notification-${event.notificationId}`,
    data: { url, kind: "feed", notificationId: event.notificationId },
  };
}
