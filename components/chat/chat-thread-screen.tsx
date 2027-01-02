"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { Avatar } from "@/components/app/avatar";
import { PushedScreen } from "@/components/app/pushed-screen";
import { AttachmentSheet } from "@/components/chat/attachment-sheet";
import { useChats } from "@/components/chat/chats-provider";
import { ChatImageViewer, ChatMediaContent } from "@/components/chat/chat-media";
import { ChatRichText } from "@/components/chat/chat-rich-text";
import { GroupInfoSheet } from "@/components/chat/group-info-sheet";
import { useE2ee } from "@/components/e2ee/e2ee-provider";
import { usePresence } from "@/components/presence/presence-provider";
import {
  DeleteMessageSheet,
  MessageActionSheet,
} from "@/components/chat/message-action-sheet";
import { useVoiceRecorder, type VoiceRecordingResult } from "@/components/chat/use-voice-recorder";
import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ChatIcon,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  MicIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  ReplyIcon,
  SendIcon,
  TrashIcon,
  UsersIcon,
  XIcon,
} from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import {
  deleteMessage,
  editMessage,
  markConversationRead,
  sendMediaMessage,
  sendMessage,
  toggleMessageReaction,
} from "@/lib/chat/actions";
import {
  CHAT_BODY_MAX,
  CHAT_COUNTER_THRESHOLD,
  CHAT_IMAGE_TYPES,
  CHAT_TYPING_THROTTLE_MS,
  CHAT_TYPING_TIMEOUT_MS,
  CHAT_VIDEO_TYPES,
} from "@/lib/chat/constants";
import {
  baseMime,
  mediaStoragePath,
  removeChatMedia,
  validateMediaFile,
} from "@/lib/chat/media";
import { decryptChatMessage, decryptChatMessages, e2eeErrorKey } from "@/lib/chat/e2ee";
import {
  applyReactionDelta,
  dayKey,
  formatDayLabel,
  formatDuration,
  formatMessageTime,
  hasServerMessage,
  kindLabel,
  mergeServerMessages,
  messagePreviewText,
  sortLocalMessages,
  toLocalMessage,
  upsertServerMessage,
} from "@/lib/chat/messages";
import {
  fetchChatMessage,
  fetchConversationHeader,
  fetchConversationMembers,
  fetchMessagesPage,
} from "@/lib/chat/query";
import {
  authenticateRealtime,
  isRecord,
  mapPayloadMessage,
  parseBool,
  parseSeq,
  removeChannelsForTopic,
} from "@/lib/chat/realtime";
import type {
  ChatMember,
  ChatMessage,
  ChatMessageKind,
  ConversationKind,
  GroupRole,
  LocalMessage,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { isE2eeError } from "@/lib/e2ee/errors";
import { decryptEnvelopeForUser, primeDecryptCache } from "@/lib/e2ee/service";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const IMAGE_ACCEPT = CHAT_IMAGE_TYPES.join(",");
const VIDEO_ACCEPT = CHAT_VIDEO_TYPES.join(",");

interface ChatThreadScreenProps {
  meId: string;
  conversationId: string;
  kind: ConversationKind;
  title: string | null;
  avatarUrl: string | null;
  /** True when this conversation is a group (title/avatar/member metadata). */
  myRole: GroupRole;
  memberCount: number;
  /** Initial members (groups only; empty for direct chats). */
  initialMembers: ChatMember[];
  otherUser: {
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
  };
  /** The other member's read cursor from the server (for initial read ticks). */
  initialOtherLastReadSeq: number;
  /** Oldest-first newest page from the server. */
  initialMessages: ChatMessage[];
  initialHasMore: boolean;
  /** True when the initial message page failed; the thread shows Retry. */
  initialFailed: boolean;
  /** Server render timestamp so day labels agree through hydration. */
  initialNow: number;
}

interface PendingMedia {
  kind: "image" | "video";
  file: File;
  url: string;
  mime: string;
}

interface EditTarget {
  key: string;
  id: string;
  kind: ChatMessageKind;
  e2ee_version: number;
}

interface ReactionPayload {
  conversation_id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  removed: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function parseTopicRead(
  payload: unknown,
): { conversation_id: string; user_id: string; last_read_seq: number } | null {
  if (!isRecord(payload)) return null;
  const seq = parseSeq(payload.last_read_seq);
  if (
    seq === null ||
    typeof payload.conversation_id !== "string" ||
    typeof payload.user_id !== "string"
  ) {
    return null;
  }
  return {
    conversation_id: payload.conversation_id,
    user_id: payload.user_id,
    last_read_seq: seq,
  };
}

function parseReactionPayload(payload: unknown): ReactionPayload | null {
  if (!isRecord(payload)) return null;
  if (
    typeof payload.conversation_id !== "string" ||
    typeof payload.message_id !== "string" ||
    typeof payload.user_id !== "string" ||
    typeof payload.emoji !== "string" ||
    payload.emoji === ""
  ) {
    return null;
  }
  return {
    conversation_id: payload.conversation_id,
    message_id: payload.message_id,
    user_id: payload.user_id,
    emoji: payload.emoji,
    removed: parseBool(payload.removed),
  };
}

/** Build reply-quote fields for a new optimistic message (null target = not a reply). */
function buildReplyFields(
  target: LocalMessage | null,
  meId: string,
  otherName: string,
): Pick<
  LocalMessage,
  | "reply_to_id"
  | "reply_body"
  | "reply_e2ee_version"
  | "reply_kind"
  | "reply_sender_id"
  | "reply_sender_name"
  | "reply_deleted"
> {
  if (!target || !target.id) {
    return {
      reply_to_id: null,
      reply_body: null,
      reply_e2ee_version: 0,
      reply_kind: null,
      reply_sender_id: null,
      reply_sender_name: null,
      reply_deleted: false,
    };
  }
  const mine = target.sender_id === meId;
  return {
    reply_to_id: target.id,
    reply_body: target.deleted_at ? null : target.body || null,
    reply_e2ee_version: target.e2ee_version,
    reply_kind: target.kind,
    reply_sender_id: target.sender_id,
    reply_sender_name: mine
      ? t("chat.youName")
      : target.sender_display_name || target.sender_username || otherName,
    reply_deleted: Boolean(target.deleted_at),
  };
}

/** Group a message's individual reactions into emoji totals, in first-seen order. */
function groupReactions(
  reactions: LocalMessage["reactions"],
  meId: string,
): Array<{ emoji: string; count: number; mine: boolean }> {
  const map = new Map<string, { emoji: string; count: number; mine: boolean }>();
  for (const reaction of reactions) {
    const existing = map.get(reaction.emoji);
    if (existing) {
      existing.count += 1;
      if (reaction.user_id === meId) existing.mine = true;
    } else {
      map.set(reaction.emoji, {
        emoji: reaction.emoji,
        count: 1,
        mine: reaction.user_id === meId,
      });
    }
  }
  return Array.from(map.values());
}

function MessageSkeleton({ mine, width }: { mine: boolean; width: string }) {
  return (
    <div aria-hidden="true" className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "h-12 rounded-2xl bg-surface",
          width,
          mine ? "rounded-br-md" : "rounded-bl-md",
        )}
      />
    </div>
  );
}

function MessageListSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      <MessageSkeleton mine={false} width="w-3/5" />
      <MessageSkeleton mine={true} width="w-2/5" />
      <MessageSkeleton mine={false} width="w-2/3" />
      <MessageSkeleton mine={true} width="w-1/2" />
      <MessageSkeleton mine={false} width="w-1/3" />
    </div>
  );
}

interface MessageRowProps {
  message: LocalMessage;
  meId: string;
  isGroup: boolean;
  senderName: string;
  otherName: string;
  replyName: string;
  quotedMessage: LocalMessage | null;
  readThreshold: number;
  displayTimeZone: string | undefined;
  decryptSettled: boolean;
  onOpenOptions: (key: string) => void;
  onRetry: (key: string) => void;
  onReaction: (message: LocalMessage, emoji: string) => void;
  onOpenImage: (url: string) => void;
}

/**
 * One message bubble, memoized so typing in the composer (or unrelated
 * state changes) never re-renders or re-tokenizes the whole history.
 */
const MessageRow = memo(function MessageRow({
  message,
  meId,
  isGroup,
  senderName,
  otherName,
  replyName,
  quotedMessage,
  readThreshold,
  displayTimeZone,
  decryptSettled,
  onOpenOptions,
  onRetry,
  onReaction,
  onOpenImage,
}: MessageRowProps) {
  const mine = message.sender_id === meId;
  const failed = message.status === "failed";
  const deleted = Boolean(message.deleted_at);
  const time = formatMessageTime(message.created_at, displayTimeZone);
  const hasVisualMedia = message.kind !== "text" && !deleted;
  const isMediaBubble = hasVisualMedia;

  const bubbleClass = cn(
    "flex max-w-full min-w-0 flex-col text-left",
    deleted
      ? "rounded-2xl border border-border bg-surface/70 px-3.5 py-2 text-muted"
      : cn(
          "rounded-2xl",
          mine ? "rounded-br-md" : "rounded-bl-md",
          failed
            ? "border border-danger/40 bg-danger/10 text-foreground"
            : mine
              ? "bubble-mine text-primary-foreground"
              : "glass-bubble text-foreground",
          isMediaBubble ? "p-1.5" : "px-3.5 py-2",
        ),
  );

  const metaTone =
    mine && !failed && !deleted ? "text-primary-foreground/80" : "text-muted";

  const retryType =
    message.kind === "text"
      ? message.body || t("chat.previewImage")
      : kindLabel(message.kind) || t("chat.previewImage");

  const showOptions = !deleted && message.id !== null;
  const optionsButton = showOptions ? (
    <button
      type="button"
      onClick={() => onOpenOptions(message.key)}
      aria-label={t("chat.messageOptions")}
      data-message-options={message.key}
      className="press flex h-11 w-11 shrink-0 items-center justify-center self-end rounded-full text-muted hover:text-foreground"
    >
      <MoreIcon className="h-4 w-4" />
    </button>
  ) : null;

  let statusNode: React.ReactNode = null;
  if (message.sender_id === meId) {
    if (message.status === "pending") {
      statusNode = (
        <>
          <ClockIcon className="h-3.5 w-3.5" />
          <span className="sr-only">{t("chat.statusPending")}</span>
        </>
      );
    } else if (message.status === "failed") {
      statusNode = <span className="sr-only">{t("chat.statusFailed")}</span>;
    } else {
      const read = message.seq !== null && readThreshold >= message.seq;
      statusNode = read ? (
        <>
          <CheckCheckIcon className="h-4 w-4" />
          <span className="sr-only">{t("chat.statusRead")}</span>
        </>
      ) : (
        <>
          <CheckIcon className="h-3.5 w-3.5" />
          <span className="sr-only">{t("chat.statusSent")}</span>
        </>
      );
    }
  }

  let replyQuote: React.ReactNode = null;
  if (message.reply_to_id) {
    const bubbleTone =
      mine && !failed && !deleted ? "text-primary-foreground" : "text-foreground";
    let replyPreview: string;
    if (message.reply_deleted) {
      replyPreview = t("chat.replyDeleted");
    } else if (message.reply_body) {
      replyPreview =
        messagePreviewText(message.reply_kind ?? "text", message.reply_body) ||
        t("chat.replyUnavailable");
    } else if (quotedMessage) {
      replyPreview = quotedMessage.deleted_at
        ? t("chat.replyDeleted")
        : quotedMessage.e2ee_locked
          ? t("chat.replyEncryptedLocked")
          : messagePreviewText(quotedMessage.kind, quotedMessage.body) ||
            (quotedMessage.e2ee_version === 1
              ? t("chat.replyEncryptedUnavailable")
              : t("chat.replyUnavailable"));
    } else if (message.reply_e2ee_version === 1) {
      replyPreview = t("chat.replyEncryptedUnavailable");
    } else {
      replyPreview = t("chat.replyUnavailable");
    }
    replyQuote = (
      <div
        data-reply-quote="true"
        className={cn(
          "rounded-lg border-l-2 px-2 py-1",
          mine && !failed && !deleted
            ? "border-primary-foreground/70 bg-primary-foreground/15"
            : "border-primary bg-background/60",
        )}
      >
        <span
          className={cn(
            "block truncate text-[11px] leading-tight font-semibold",
            bubbleTone,
          )}
        >
          {replyName}
        </span>
        <span
          className={cn(
            "mt-0.5 line-clamp-2 block text-xs leading-snug break-words",
            mine && !failed && !deleted ? "text-primary-foreground/85" : "text-muted",
          )}
        >
          {replyPreview}
        </span>
      </div>
    );
  }

  let reactionsNode: React.ReactNode = null;
  if (!message.deleted_at && message.reactions.length > 0) {
    const groups = groupReactions(message.reactions, meId);
    reactionsNode = (
      <div
        role="group"
        aria-label={t("chat.reactionsAria")}
        className="mt-0.5 flex flex-wrap items-center gap-0.5"
      >
        {groups.map((group) => (
          <button
            key={group.emoji}
            type="button"
            onClick={() => onReaction(message, group.emoji)}
            disabled={!message.id}
            aria-pressed={group.mine}
            aria-label={
              group.mine
                ? t("chat.reactionRemoveAria", { emoji: group.emoji })
                : t("chat.reactionAriaCount", { emoji: group.emoji, count: group.count })
            }
            data-reaction-chip={group.emoji}
            className="press flex h-11 min-w-11 items-center justify-center rounded-full disabled:cursor-default"
          >
            <span
              className={cn(
                "flex h-7 items-center gap-1 rounded-full px-2 text-xs leading-none font-semibold",
                group.mine
                  ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                  : "bg-surface text-foreground ring-1 ring-border/60",
              )}
            >
              <span aria-hidden="true" className="text-sm leading-none">
                {group.emoji}
              </span>
              <span className="tabular-nums">{group.count}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  let content: React.ReactNode;
  if (deleted) {
    content = (
      <span className="flex items-center gap-1.5 text-sm leading-snug text-muted italic">
        <TrashIcon className="h-4 w-4 shrink-0" />
        {t("chat.deletedMessage")}
      </span>
    );
  } else {
    const textBlock =
      message.kind === "text" ? (
        message.e2ee_locked ? (
          <span
            data-e2ee-locked="true"
            data-e2ee-pending={!decryptSettled ? "true" : "false"}
            className={cn(
              "flex items-start text-[13px] leading-snug italic",
              mine && !failed ? "text-primary-foreground/85" : "text-muted",
            )}
          >
            {decryptSettled ? t("chat.messageUnavailable") : t("chat.decrypting")}
          </span>
        ) : failed ? (
          <span className="block text-[15px] leading-snug break-words whitespace-pre-wrap">
            {message.body}
          </span>
        ) : (
          <ChatRichText text={message.body} className="block text-[15px] leading-snug" />
        )
      ) : (
        <>
          <ChatMediaContent
            message={message}
            otherName={otherName}
            mine={mine && !failed}
            onOpenImage={onOpenImage}
          />
          {message.body.trim() ? (
            <div className="mt-1.5 px-1.5">
              {failed ? (
                <span className="block text-[15px] leading-snug break-words whitespace-pre-wrap">
                  {message.body}
                </span>
              ) : (
                <ChatRichText text={message.body} className="block text-[15px] leading-snug" />
              )}
            </div>
          ) : null}
        </>
      );

    content = (
      <>
        {message.reply_to_id ? (
          <div className={cn("mb-1.5", isMediaBubble && "mx-1 mt-1")}>{replyQuote}</div>
        ) : null}
        {textBlock}
      </>
    );
  }

  return (
    <div
      data-message-key={message.key}
      data-message-id={message.id ?? undefined}
      data-message-client-id={message.client_id}
      data-message-seq={message.seq ?? undefined}
      data-message-kind={message.kind}
      data-message-status={message.status}
      data-message-deleted={deleted ? "true" : "false"}
      data-message-e2ee={
        message.e2ee_version === 1 ? (message.e2ee_locked ? "locked" : "decrypted") : "plain"
      }
      data-mine={mine ? "true" : "false"}
      className={cn("flex items-end gap-0.5", mine ? "justify-end" : "justify-start")}
    >
      {mine && optionsButton}
      <div
        className={cn(
          "flex min-w-0 max-w-[78%] flex-col",
          mine ? "items-end" : "items-start",
        )}
      >
        <div className={bubbleClass}>
          {isGroup && !mine ? (
            <span
              data-sender-name="true"
              className={cn(
                "block max-w-full truncate text-xs leading-tight font-semibold",
                deleted ? "mb-1 text-muted" : "text-primary",
                isMediaBubble && "px-1.5 pt-0.5",
                !deleted && !isMediaBubble && "mb-0.5",
              )}
            >
              {senderName}
            </span>
          ) : null}
          {content}
          <span
            className={cn(
              "mt-1 flex items-center justify-end gap-1 text-[10px] leading-none",
              isMediaBubble && "px-1.5 pb-0.5",
              metaTone,
            )}
          >
            {message.edited_at && !deleted ? <span>{t("chat.edited")}</span> : null}
            <span>{time}</span>
            {statusNode}
          </span>

          {failed ? (
            <button
              type="button"
              onClick={() => onRetry(message.key)}
              aria-label={
                message.kind === "text"
                  ? t("chat.retryFailedAria", { body: message.body })
                  : t("chat.retryMediaAria", { type: retryType })
              }
              data-retry-message={message.key}
              className="press mt-1.5 flex min-h-11 w-full items-center gap-1.5 rounded-xl bg-danger/10 px-2.5 py-2 text-left text-xs leading-snug font-semibold text-danger hover:bg-danger/15"
            >
              <ClockIcon className="h-4 w-4 shrink-0" />
              {t("chat.failedTapRetry")}
            </button>
          ) : null}
        </div>
        {reactionsNode}
      </div>
      {!mine && optionsButton}
    </div>
  );
});

/**
 * 1:1 rich chat thread: server-seeded newest page (oldest first on screen),
 * optimistic send for text/photos/videos/voice notes with pending / sent /
 * read / failed states and tap-to-retry, private Realtime Broadcast for
 * incoming messages, edits, deletes, reactions, read receipts and typing,
 * reply quotes, emoji reactions, inline edit, confirmed delete, linkified
 * plain-text bodies, date separators, keyset older-history loading with scroll
 * preservation, and a composer with attachment sheet, voice recorder and
 * Enter-to-send (Shift+Enter adds a newline).
 */
export function ChatThreadScreen({
  meId,
  conversationId,
  kind,
  title,
  avatarUrl,
  myRole,
  memberCount,
  initialMembers,
  otherUser,
  initialOtherLastReadSeq,
  initialMessages,
  initialHasMore,
  initialFailed,
  initialNow,
}: ChatThreadScreenProps) {
  const router = useRouter();
  const { refreshUnread, setActiveConversationId, subscribe } = useChats();
  const {
    encryptText,
    enabled: encryptionEnabled,
    status: e2eeStatus,
    epoch: e2eeEpoch,
  } = useE2ee();
  const isGroup = kind === "group";
  // The server renders timestamps in UTC; during SSR and the hydration render
  // the client does the same, then switches to the viewer's local timezone.
  const hydrated = useHydrated();
  const displayTimeZone = hydrated ? undefined : "UTC";
  const otherPresence = usePresence(isGroup ? null : otherUser.id);

  const [messages, setMessages] = useState<LocalMessage[]>(() =>
    initialFailed ? [] : initialMessages.map((message) => toLocalMessage(message, meId)),
  );
  const [decryptSettled, setDecryptSettled] = useState(false);
  // Quoted messages outside the loaded page, fetched + decrypted on demand for
  // encrypted reply quotes.
  const [quotedCache, setQuotedCache] = useState<Record<string, LocalMessage>>({});
  const [hasMore, setHasMore] = useState(initialFailed ? false : initialHasMore);
  const [messagesFailed, setMessagesFailed] = useState(initialFailed);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadOlderFailed, setLoadOlderFailed] = useState(false);
  const [otherLastReadSeq, setOtherLastReadSeq] = useState(initialOtherLastReadSeq);
  const [groupTitle, setGroupTitle] = useState(title);
  const [groupAvatarUrl] = useState(avatarUrl);
  const [role, setRole] = useState<GroupRole>(myRole);
  const [memberCountState, setMemberCountState] = useState(memberCount);
  const [members, setMembers] = useState<ChatMember[]>(initialMembers);
  const [infoOpen, setInfoOpen] = useState(false);
  const [typers, setTypers] = useState<Record<string, string>>({});
  const [body, setBody] = useState("");
  const [composerError, setComposerError] = useState<string | null>(null);
  const [showNewPill, setShowNewPill] = useState(false);
  const [now, setNow] = useState(() => initialNow);

  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [locationPending, setLocationPending] = useState(false);
  const [replyTargetKey, setReplyTargetKey] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionTargetKey, setActionTargetKey] = useState<string | null>(null);
  const [deleteTargetKey, setDeleteTargetKey] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const nearBottomRef = useRef(true);
  const scrollAfterRenderRef = useRef<"bottom" | null>(null);
  const preserveScrollRef = useRef<{ height: number; top: number } | null>(null);
  const localOrderRef = useRef(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const membersRef = useRef(members);
  membersRef.current = members;

  const pendingUrlRef = useRef<string | null>(null);
  const localUrlsRef = useRef<Set<string>>(new Set());
  const previousDraftRef = useRef("");
  const reactionBusyRef = useRef<Set<string>>(new Set());

  const maxSeqRef = useRef(0);
  const markedSeqRef = useRef(0);
  const markingRef = useRef(false);
  const markReadRef = useRef<(seq: number) => void>(() => {});

  const loadingOlderRef = useRef(false);
  const loadedOlderRef = useRef(0);
  const loadingMessagesRef = useRef(false);
  const resyncingRef = useRef(false);
  const lastSyncAtRef = useRef(initialNow);
  const subscribedOnceRef = useRef(false);

  // Decrypt any masked/locked encrypted rows held in state (initial server
  // page, or rows that arrived before this browser had its key). Re-runs when
  // the E2EE key epoch changes after auto-enrollment or recovery.
  useEffect(() => {
    setDecryptSettled(false);
    if (isGroup) {
      setDecryptSettled(true);
      return;
    }
    const pending = messagesRef.current.filter(
      (row) => row.e2ee_version === 1 && row.e2ee_locked && row.e2ee_ciphertext,
    );
    if (pending.length === 0) {
      setDecryptSettled(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      const uniqueCiphertexts = Array.from(
        new Set(
          pending
            .map((row) => row.e2ee_ciphertext)
            .filter((value): value is string => Boolean(value)),
        ),
      );
      const settled = await Promise.all(
        uniqueCiphertexts.map(
          async (ciphertext) =>
            [
              ciphertext,
              await decryptEnvelopeForUser(meId, conversationId, ciphertext),
            ] as const,
        ),
      );
      const results = new Map<string, { ok: boolean; text: string }>(settled);
      if (cancelled || !mountedRef.current) return;
      setMessages((prev) =>
        prev.map((row) => {
          if (row.e2ee_version !== 1 || !row.e2ee_locked || !row.e2ee_ciphertext) return row;
          const result = results.get(row.e2ee_ciphertext);
          if (!result) return row;
          return result.ok
            ? {
                ...row,
                body: result.text,
                e2ee_locked: false,
                e2ee_ciphertext: null,
              }
            : { ...row, e2ee_locked: true };
        }),
      );
      setDecryptSettled(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, e2eeEpoch, isGroup, meId]);

  // Resolve encrypted reply quotes whose target is not in the loaded page (or
  // is still locked) by fetching that message and decrypting it locally.
  const quoteAttemptsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (isGroup) return;
    const needed: string[] = [];
    for (const row of messages) {
      const id = row.reply_to_id;
      if (!id || row.reply_deleted || row.reply_body) continue;
      if (row.reply_e2ee_version !== 1) continue;
      if (messages.some((item) => item.id === id)) continue;
      if (quotedCache[id] && !quotedCache[id].e2ee_locked) continue;
      if (quoteAttemptsRef.current.get(id) === e2eeEpoch) continue;
      needed.push(id);
    }
    if (needed.length === 0) return;
    let cancelled = false;
    for (const id of needed) quoteAttemptsRef.current.set(id, e2eeEpoch);
    void (async () => {
      const fetched: Record<string, LocalMessage> = {};
      await Promise.all(
        needed.map(async (id) => {
          try {
            const raw = await fetchChatMessage(createClient(), id);
            const decoded = await decryptChatMessage(meId, raw);
            fetched[id] = toLocalMessage(decoded, meId);
          } catch {
            // Leave the placeholder; next epoch or reload retries.
          }
        }),
      );
      if (cancelled || !mountedRef.current || Object.keys(fetched).length === 0) return;
      setQuotedCache((prev) => ({ ...prev, ...fetched }));
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, e2eeEpoch, isGroup, meId, messages, quotedCache]);

  const typingChannelRef = useRef<RealtimeChannel | null>(null);
  const typingTimeoutsRef = useRef<Map<string, number>>(new Map());
  const lastTypingSentRef = useRef(0);
  const typingActiveRef = useRef(false);

  const groupName = groupTitle || t("chat.groupFallbackName");
  const name = isGroup
    ? groupName
    : otherUser.display_name || otherUser.username || t("app.name");
  const nameRef = useRef(name);
  nameRef.current = name;

  const groupOthers = useMemo(
    () => (isGroup ? members.filter((member) => member.user_id !== meId) : []),
    [isGroup, meId, members],
  );
  // Group read ticks turn double-check only once every other member has read
  // the message; direct chats keep using the peer's cursor.
  const readThreshold = isGroup
    ? groupOthers.length > 0
      ? Math.min(...groupOthers.map((member) => member.last_read_seq))
      : otherLastReadSeq
    : otherLastReadSeq;

  function userNameFor(userId: string | null | undefined): string {
    if (!userId) return t("chat.someone");
    if (userId === meId) {
      const me = members.find((member) => member.user_id === meId);
      return me?.display_name || me?.username || t("chat.youName");
    }
    const member = members.find((row) => row.user_id === userId);
    if (member) return member.display_name || member.username || t("chat.someone");
    if (!isGroup && userId === otherUser.id) return name;
    return t("chat.someone");
  }

  function senderNameForMessage(message: LocalMessage): string {
    return (
      message.sender_display_name ||
      message.sender_username ||
      userNameFor(message.sender_id)
    );
  }

  const typingNames = Object.values(typers);
  const typing = typingNames.length > 0;
  const typingLabel = !typing
    ? ""
    : isGroup
      ? typingNames.length === 1
        ? t("chat.typingOne", { name: typingNames[0] })
        : t("chat.typingMany", { names: typingNames.join(", ") })
      : t("chat.typing");

  // Derived from the live list so reply/edit/options/delete always see the
  // newest body, reactions and tombstone state for the selected message.
  const replyTarget = useMemo(
    () => (replyTargetKey ? (messages.find((row) => row.key === replyTargetKey) ?? null) : null),
    [messages, replyTargetKey],
  );
  const actionTarget = useMemo(
    () => (actionTargetKey ? (messages.find((row) => row.key === actionTargetKey) ?? null) : null),
    [actionTargetKey, messages],
  );
  const deleteTarget = useMemo(
    () => (deleteTargetKey ? (messages.find((row) => row.key === deleteTargetKey) ?? null) : null),
    [deleteTargetKey, messages],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pendingUrlRef.current) {
        URL.revokeObjectURL(pendingUrlRef.current);
        pendingUrlRef.current = null;
      }
      for (const url of localUrlsRef.current) URL.revokeObjectURL(url);
      localUrlsRef.current.clear();
    };
  }, []);

  // Mark this conversation as the open thread so the app-wide alert host does
  // not duplicate-alert for messages arriving while it is visible.
  useEffect(() => {
    setActiveConversationId(conversationId);
    return () => {
      setActiveConversationId((current) => (current === conversationId ? null : current));
    };
  }, [conversationId, setActiveConversationId]);

  // Keep "Today"/"Yesterday" labels and the header fresh across midnight.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // ---------------------------------------------------------------------------
  // Read cursor: opening or keeping the visible thread marks everything loaded
  // as read; the RPC clamps to the newest message and never moves backwards.
  // ---------------------------------------------------------------------------
  const maxSeq = useMemo(
    () =>
      messages.reduce(
        (max, message) => (message.seq !== null && message.seq > max ? message.seq : max),
        0,
      ),
    [messages],
  );

  useEffect(() => {
    maxSeqRef.current = maxSeq;
  }, [maxSeq]);

  const markRead = useCallback(
    async (seq: number) => {
      if (!seq || seq <= markedSeqRef.current || markingRef.current) return;
      markingRef.current = true;
      let succeeded = false;
      try {
        const supabase = createClient();
        const stored = await markConversationRead(supabase, conversationId, seq);
        markedSeqRef.current = Math.max(markedSeqRef.current, stored || seq);
        succeeded = true;
        void refreshUnread();
      } catch {
        // Keep the old cursor; the next message or visibility change retries.
      } finally {
        markingRef.current = false;
        if (
          succeeded &&
          mountedRef.current &&
          document.visibilityState === "visible" &&
          maxSeqRef.current > markedSeqRef.current
        ) {
          markReadRef.current(maxSeqRef.current);
        }
      }
    },
    [conversationId, refreshUnread],
  );
  markReadRef.current = (seq: number) => {
    void markRead(seq);
  };

  useEffect(() => {
    if (maxSeq > 0 && document.visibilityState === "visible") {
      markReadRef.current(maxSeq);
    }
  }, [maxSeq]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && maxSeqRef.current > 0) {
        markReadRef.current(maxSeqRef.current);
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && maxSeqRef.current > 0) {
        markReadRef.current(maxSeqRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Scrolling: start at the newest message, keep pinned to the bottom when a
  // message arrives while already near it, otherwise offer a "New message"
  // pill, and preserve the viewport when older history is prepended.
  // ---------------------------------------------------------------------------
  useIsoLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useIsoLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (preserveScrollRef.current) {
      const { height, top } = preserveScrollRef.current;
      preserveScrollRef.current = null;
      el.scrollTop = el.scrollHeight - height + top;
      return;
    }

    if (scrollAfterRenderRef.current === "bottom") {
      scrollAfterRenderRef.current = null;
      el.scrollTop = el.scrollHeight;
      nearBottomRef.current = true;
    }
  }, [messages]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 80;
    nearBottomRef.current = near;
    if (near && showNewPill) setShowNewPill(false);
  }

  function jumpToBottom() {
    setShowNewPill(false);
    nearBottomRef.current = true;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  // ---------------------------------------------------------------------------
  // Sending: optimistic append, idempotent insert with a stable client_id,
  // media upload first (deterministic path from client_id), settle in place on
  // ack/echo, and keep failed bubbles for tap-to-retry.
  // ---------------------------------------------------------------------------
  const deliverMessage = useCallback(
    async (row: LocalMessage) => {
      try {
        const supabase = createClient();
        let saved: ChatMessage;
        let encryptedText = false;

        if (row.kind === "text") {
          let outgoingBody = row.body;
          if (!isGroup && encryptionEnabled) {
            // Direct-chat text (including shared location links) is encrypted
            // per active device of both members before it ever reaches the DB.
            outgoingBody = await encryptText({
              conversationId,
              otherUserId: otherUser.id,
              plaintext: row.body,
            });
            encryptedText = true;
          }
          saved = await sendMessage(supabase, {
            conversationId,
            senderId: meId,
            body: outgoingBody,
            clientId: row.client_id,
            kind: "text",
            e2eeVersion: encryptedText ? 1 : 0,
            replyToId: row.reply_to_id,
          });
        } else {
          const mime = baseMime(row.media_mime ?? row.local_media_file?.type ?? "");
          if (row.local_media_file) {
            const path = mediaStoragePath(conversationId, meId, row.client_id, mime);
            saved = await sendMediaMessage(supabase, {
              conversationId,
              senderId: meId,
              body: row.body,
              clientId: row.client_id,
              kind: row.kind,
              replyToId: row.reply_to_id,
              mediaPath: path,
              mediaMime: mime,
              mediaFile: row.local_media_file,
              mediaDurationMs: row.media_duration_ms,
              mediaWidth: row.media_width,
              mediaHeight: row.media_height,
            });
          } else if (row.media_path) {
            saved = await sendMessage(supabase, {
              conversationId,
              senderId: meId,
              body: row.body,
              clientId: row.client_id,
              kind: row.kind,
              replyToId: row.reply_to_id,
              mediaPath: row.media_path,
              mediaMime: mime,
              mediaDurationMs: row.media_duration_ms,
              mediaWidth: row.media_width,
              mediaHeight: row.media_height,
            });
          } else {
            throw new Error("Missing media attachment");
          }
        }

        let display: ChatMessage;
        if (encryptedText) {
          // We produced this plaintext and just stored its envelope; skip a
          // local ECDH decrypt round trip and prime the cache for the echo.
          primeDecryptCache(meId, conversationId, saved.body, row.body);
          display = {
            ...saved,
            body: row.body,
            e2ee_ciphertext: saved.body,
            e2ee_locked: false,
          };
        } else {
          display = await decryptChatMessage(meId, saved);
        }
        if (!mountedRef.current) return;
        setComposerError(null);
        setMessages((prev) => upsertServerMessage(prev, display, meId));
      } catch (error) {
        if (!mountedRef.current) return;
        if (isE2eeError(error)) setComposerError(t(e2eeErrorKey(error)));
        setMessages((prev) =>
          prev.map((row_) =>
            row_.key === row.key && row_.status === "pending"
              ? { ...row_, status: "failed" as const }
              : row_,
          ),
        );
      }
    },
    [conversationId, encryptText, encryptionEnabled, isGroup, meId, otherUser.id],
  );

  function clearPendingMedia() {
    if (pendingUrlRef.current) {
      URL.revokeObjectURL(pendingUrlRef.current);
      pendingUrlRef.current = null;
    }
    setPendingMedia(null);
    if (photoInputRef.current) photoInputRef.current.value = "";
    if (videoInputRef.current) videoInputRef.current.value = "";
  }

  const stopTyping = useCallback(() => {
    if (!typingActiveRef.current) return;
    typingActiveRef.current = false;
    lastTypingSentRef.current = 0;
    const channel = typingChannelRef.current;
    if (!channel) return;
    try {
      void channel
        .send({
          type: "broadcast",
          event: "typing",
          payload: { user_id: meId, typing: false },
        })
        .catch(() => {});
    } catch {
      // Typing is best-effort.
    }
  }, [meId]);

  // ---------------------------------------------------------------------------
  // Voice recording: once the recorder delivers a validated clip, send it as
  // an optimistic audio message. The clip stays on the row for retry.
  // ---------------------------------------------------------------------------
  const handleVoiceComplete = useCallback(
    ({ file, mime, durationMs }: VoiceRecordingResult) => {
      if (!mountedRef.current) return;
      const clientId = crypto.randomUUID();
      const key = `c:${clientId}`;
      const url = URL.createObjectURL(file);
      localUrlsRef.current.add(url);
      const replyFields = buildReplyFields(
        replyTargetKey
          ? (messagesRef.current.find((row) => row.key === replyTargetKey) ?? null)
          : null,
        meId,
        name,
      );
      const optimistic: LocalMessage = {
        key,
        id: null,
        conversation_id: conversationId,
        sender_id: meId,
        seq: null,
        kind: "audio",
        body: "",
        e2ee_version: 0,
        e2ee_ciphertext: null,
        e2ee_locked: false,
        client_id: clientId,
        media_path: null,
        media_mime: mime,
        media_duration_ms: Math.round(durationMs),
        media_width: null,
        media_height: null,
        ...replyFields,
        edited_at: null,
        deleted_at: null,
        created_at: new Date().toISOString(),
        reactions: [],
        status: "pending",
        local_order: ++localOrderRef.current,
        local_media_url: url,
        local_media_file: file,
      };

      setComposerError(null);
      setReplyTargetKey(null);
      setShowNewPill(false);
      scrollAfterRenderRef.current = "bottom";
      setMessages((prev) => sortLocalMessages([...prev, optimistic]));
      void deliverMessage(optimistic);
    },
    [conversationId, deliverMessage, meId, name, replyTargetKey],
  );

  const handleVoiceError = useCallback((key: Parameters<typeof t>[0]) => {
    if (!mountedRef.current) return;
    setComposerError(t(key));
  }, []);

  const {
    recording,
    elapsedMs: recordingElapsedMs,
    start: startRecording,
    stop: stopRecording,
    cancel: cancelRecording,
  } = useVoiceRecorder({
    onComplete: handleVoiceComplete,
    onError: handleVoiceError,
  });

  // ---------------------------------------------------------------------------
  // Realtime: private DB broadcast topic "conversation:<id>" for messages,
  // edits, deletes, reactions and read receipts; separate client-broadcast
  // "typing:<id>" topic for typing signals.
  // ---------------------------------------------------------------------------
  const syncNewest = useCallback(async () => {
    if (resyncingRef.current) return;
    resyncingRef.current = true;
    lastSyncAtRef.current = Date.now();
    try {
      const supabase = createClient();
      const [page, header, memberList] = await Promise.all([
        fetchMessagesPage(supabase, conversationId, null),
        fetchConversationHeader(supabase, conversationId),
        isGroup
          ? fetchConversationMembers(supabase, conversationId)
          : Promise.resolve<ChatMember[]>([]),
      ]);
      if (!mountedRef.current) return;
      if (!header) {
        // Removed from the group (or the conversation no longer exists).
        router.replace("/chats");
        return;
      }

      // Decrypt encrypted rows before they enter the message list so raw
      // envelopes never render as bubble text.
      const decodedMessages = isGroup
        ? page.messages
        : await decryptChatMessages(meId, page.messages);
      if (!mountedRef.current) return;

      const hadNew = decodedMessages.some(
        (message) => !hasServerMessage(messagesRef.current, message, meId),
      );

      if (hadNew) {
        // Replace loaded history with the newest page so there can never be a
        // gap (e.g. many messages arrived while the tab was hidden). Older
        // messages stay reachable through load-older.
        loadedOlderRef.current = 0;
        setMessages((prev) =>
          mergeServerMessages(
            prev.filter((row) => row.seq === null),
            decodedMessages,
            meId,
          ),
        );
        setHasMore(page.hasMore);
        if (nearBottomRef.current) scrollAfterRenderRef.current = "bottom";
        else setShowNewPill(true);
        const newestSeq = decodedMessages.reduce((max, row) => Math.max(max, row.seq), 0);
        const nextMax = Math.max(maxSeqRef.current, newestSeq);
        maxSeqRef.current = nextMax;
        if (document.visibilityState === "visible" && nextMax > 0) {
          markReadRef.current(nextMax);
        }
      } else {
        setMessages((prev) => mergeServerMessages(prev, decodedMessages, meId));
        setHasMore((prev) =>
          loadedOlderRef.current === 0 ? page.hasMore : page.hasMore ? prev : false,
        );
      }
      setMessagesFailed(false);
      if (header.kind === "group") {
        setGroupTitle(header.title);
        setRole(header.my_role);
        setMemberCountState(header.member_count);
        setMembers(memberList);
      }
      setOtherLastReadSeq((prev) => Math.max(prev, header.other_last_read_seq));
    } catch {
      // Keep the current thread; the next event, focus or reconnect resyncs.
    } finally {
      resyncingRef.current = false;
    }
  }, [conversationId, isGroup, meId, router]);

  const refreshGroupState = useCallback(async () => {
    try {
      const supabase = createClient();
      const [header, memberList] = await Promise.all([
        fetchConversationHeader(supabase, conversationId),
        fetchConversationMembers(supabase, conversationId),
      ]);
      if (!mountedRef.current) return;
      if (!header) {
        router.replace("/chats");
        return;
      }
      if (header.kind === "group") {
        setGroupTitle(header.title);
        setRole(header.my_role);
        setMemberCountState(header.member_count);
        setMembers(memberList);
      }
      setOtherLastReadSeq((prev) => Math.max(prev, header.other_last_read_seq));
    } catch {
      // Keep the current view; the next live event or focus resyncs.
    }
  }, [conversationId, router]);

  // The user topic also carries membership refresh hints (for example being
  // removed from a group, where the conversation topic may already be closed
  // to us); refresh or leave the thread when one names this conversation.
  useEffect(() => {
    if (!isGroup) return;
    return subscribe((event) => {
      if (event.kind === "update" && event.conversation_id === conversationId) {
        void refreshGroupState();
      }
    });
  }, [conversationId, isGroup, refreshGroupState, subscribe]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastSyncAtRef.current < 2500) return;
      void syncNewest();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void syncNewest();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [syncNewest]);

  const handleIncomingMessage = useCallback(
    (incoming: ChatMessage) => {
      if (incoming.conversation_id !== conversationId) return;
      const alreadyKnown =
        hasServerMessage(messagesRef.current, incoming, meId) ||
        messagesRef.current.some(
          (row) => row.client_id === incoming.client_id && row.sender_id === incoming.sender_id,
        );
      setMessages((prev) => upsertServerMessage(prev, incoming, meId));
      if (alreadyKnown) return;

      // A genuinely new message (not just the echo of my own optimistic send).
      if (nearBottomRef.current) scrollAfterRenderRef.current = "bottom";
      else setShowNewPill(true);

      const nextMax = Math.max(maxSeqRef.current, incoming.seq);
      maxSeqRef.current = nextMax;
      if (document.visibilityState === "visible") markReadRef.current(nextMax);
    },
    [conversationId, meId],
  );

  const handleIncomingRead = useCallback(
    (payload: { conversation_id: string; user_id: string; last_read_seq: number }) => {
      if (payload.conversation_id !== conversationId) return;
      if (isGroup) {
        if (payload.user_id === meId) return;
        setMembers((prev) =>
          prev.map((member) =>
            member.user_id === payload.user_id
              ? {
                  ...member,
                  last_read_seq: Math.max(member.last_read_seq, payload.last_read_seq),
                }
              : member,
          ),
        );
        return;
      }
      if (payload.user_id !== otherUser.id) return;
      setOtherLastReadSeq((prev) => Math.max(prev, payload.last_read_seq));
    },
    [conversationId, isGroup, meId, otherUser.id],
  );

  const handleIncomingUpdate = useCallback(
    (updated: ChatMessage) => {
      if (updated.conversation_id !== conversationId) return;
      const known = messagesRef.current.some((row) => row.id === updated.id);
      setQuotedCache((prev) => {
        if (!prev[updated.id]) return prev;
        return { ...prev, [updated.id]: toLocalMessage(updated, meId) };
      });
      if (!known) return;

      setMessages((prev) => {
        const withReplyPreviews = prev.map((row) =>
          row.reply_to_id === updated.id
            ? {
                ...row,
                reply_body: updated.deleted_at ? null : updated.body || null,
                reply_e2ee_version: updated.deleted_at ? 0 : updated.e2ee_version,
                reply_kind: updated.kind,
                reply_deleted: Boolean(updated.deleted_at),
              }
            : row,
        );
        return mergeServerMessages(withReplyPreviews, [updated], meId);
      });
    },
    [conversationId, meId],
  );

  const handleIncomingReaction = useCallback(
    (event: ReactionPayload) => {
      if (event.conversation_id !== conversationId) return;
      setMessages((prev) =>
        prev.map((row) =>
          row.id === event.message_id
            ? {
                ...row,
                reactions: applyReactionDelta(row.reactions, {
                  user_id: event.user_id,
                  emoji: event.emoji,
                  removed: event.removed,
                }),
              }
            : row,
        ),
      );
    },
    [conversationId],
  );

  useEffect(() => {
    let cancelled = false;
    let conversationChannel: RealtimeChannel | null = null;
    let typingChannel: RealtimeChannel | null = null;
    const supabase = createClient();
    const conversationTopic = `conversation:${conversationId}`;
    const typingTopic = `typing:${conversationId}`;
    setTypers({});

    const clearTypingUser = (userId: string) => {
      const timer = typingTimeoutsRef.current.get(userId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        typingTimeoutsRef.current.delete(userId);
      }
      setTypers((prev) => {
        if (!(userId in prev)) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    };

    void (async () => {
      await authenticateRealtime(supabase);
      if (cancelled) return;
      await Promise.all([
        removeChannelsForTopic(supabase, conversationTopic),
        removeChannelsForTopic(supabase, typingTopic),
      ]);
      if (cancelled) return;

      conversationChannel = supabase
        .channel(conversationTopic, { config: { private: true } })
        .on("broadcast", { event: "message" }, (broadcast) => {
          if (cancelled) return;
          const parsed = mapPayloadMessage(broadcast.payload);
          if (!parsed) return;
          void decryptChatMessage(meId, parsed).then((decoded) => {
            if (!cancelled) handleIncomingMessage(decoded);
          });
        })
        .on("broadcast", { event: "message_edit" }, (broadcast) => {
          if (cancelled) return;
          const parsed = mapPayloadMessage(broadcast.payload);
          if (!parsed) return;
          void decryptChatMessage(meId, parsed).then((decoded) => {
            if (!cancelled) handleIncomingUpdate(decoded);
          });
        })
        .on("broadcast", { event: "message_delete" }, (broadcast) => {
          if (cancelled) return;
          const parsed = mapPayloadMessage(broadcast.payload);
          if (!parsed) return;
          void decryptChatMessage(meId, parsed).then((decoded) => {
            if (!cancelled) handleIncomingUpdate(decoded);
          });
        })
        .on("broadcast", { event: "reaction" }, (broadcast) => {
          if (cancelled) return;
          const parsed = parseReactionPayload(broadcast.payload);
          if (parsed) handleIncomingReaction(parsed);
        })
        .on("broadcast", { event: "read" }, (broadcast) => {
          if (cancelled) return;
          const parsed = parseTopicRead(broadcast.payload);
          if (parsed) handleIncomingRead(parsed);
        })
        .on("broadcast", { event: "membership" }, (broadcast) => {
          if (cancelled) return;
          const payload = broadcast.payload;
          if (!isRecord(payload)) return;
          if (
            typeof payload.conversation_id === "string" &&
            payload.conversation_id !== conversationId
          ) {
            return;
          }
          if (typeof payload.title === "string") setGroupTitle(payload.title);
          if (
            (payload.action === "removed" || payload.action === "left") &&
            payload.user_id === meId
          ) {
            // Removed from the group while viewing it: leave the thread.
            router.replace("/chats");
            return;
          }
          void refreshGroupState();
        })
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            // The first subscription follows a freshly server-rendered page, so
            // skip the redundant refetch/decrypt unless the snapshot is stale.
            // Re-subscribes after a drop always catch up.
            const first = !subscribedOnceRef.current;
            subscribedOnceRef.current = true;
            if (!first || Date.now() - lastSyncAtRef.current >= 2500) {
              void syncNewest();
            }
          }
        });

      typingChannel = supabase
        .channel(typingTopic, { config: { private: true } })
        .on("broadcast", { event: "typing" }, (broadcast) => {
          if (cancelled) return;
          const payload = broadcast.payload;
          if (!isRecord(payload)) return;
          if (typeof payload.user_id !== "string") return;
          if (typeof payload.typing !== "boolean") return;
          const userId = payload.user_id;
          if (userId === meId) return;
          if (!isGroup && userId !== otherUser.id) return;

          const existingTimer = typingTimeoutsRef.current.get(userId);
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
            typingTimeoutsRef.current.delete(userId);
          }
          if (!payload.typing) {
            clearTypingUser(userId);
            return;
          }

          let memberName = nameRef.current;
          if (isGroup) {
            const member = membersRef.current.find((row) => row.user_id === userId);
            memberName = member
              ? member.display_name || member.username || t("chat.someone")
              : t("chat.someone");
          }
          setTypers((prev) => ({ ...prev, [userId]: memberName }));
          const timer = window.setTimeout(() => {
            typingTimeoutsRef.current.delete(userId);
            if (!cancelled) {
              setTypers((prev) => {
                if (!(userId in prev)) return prev;
                const next = { ...prev };
                delete next[userId];
                return next;
              });
            }
          }, CHAT_TYPING_TIMEOUT_MS);
          typingTimeoutsRef.current.set(userId, timer);
        })
        .subscribe();

      typingChannelRef.current = typingChannel;
    })();

    return () => {
      cancelled = true;
      for (const timer of typingTimeoutsRef.current.values()) window.clearTimeout(timer);
      typingTimeoutsRef.current.clear();
      const typingNow = typingChannelRef.current;
      if (typingNow && typingActiveRef.current) {
        typingActiveRef.current = false;
        try {
          void typingNow
            .send({
              type: "broadcast",
              event: "typing",
              payload: { user_id: meId, typing: false },
            })
            .catch(() => {});
        } catch {
          // The other side hides typing after its timeout anyway.
        }
      }
      typingChannelRef.current = null;
      if (conversationChannel) void supabase.removeChannel(conversationChannel);
      if (typingChannel) void supabase.removeChannel(typingChannel);
    };
  }, [
    conversationId,
    handleIncomingMessage,
    handleIncomingReaction,
    handleIncomingRead,
    handleIncomingUpdate,
    isGroup,
    meId,
    otherUser.id,
    refreshGroupState,
    router,
    syncNewest,
  ]);

  // ---------------------------------------------------------------------------
  // Composer: send new text/media/voice, edit an existing message, reply.
  // ---------------------------------------------------------------------------
  function sendTypingSignal(isTyping: boolean) {
    const channel = typingChannelRef.current;
    if (!channel) return;
    try {
      void channel
        .send({
          type: "broadcast",
          event: "typing",
          payload: { user_id: meId, typing: isTyping },
        })
        .catch(() => {});
    } catch {
      // Typing is best-effort; it never blocks composing or sending.
    }
  }

  function focusComposer() {
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
  }

  async function saveEdit() {
    if (!editTarget || savingEdit) return;
    if (editTarget.e2ee_version === 1 && e2eeStatus !== "ready") {
      setComposerError(
        t(
          e2eeStatus === "needs_recovery"
            ? "e2ee.errorNeedsRecovery"
            : e2eeStatus === "revoked"
              ? "e2ee.errorDeviceRevoked"
              : "e2ee.errorNotReady",
        ),
      );
      return;
    }
    const trimmed = body.trim();
    if (editTarget.kind === "text" && trimmed.length === 0) {
      setComposerError(t("chat.editEmpty"));
      return;
    }
    if (trimmed.length > CHAT_BODY_MAX) {
      setComposerError(t("chat.editTooLong"));
      return;
    }

    setSavingEdit(true);
    setComposerError(null);
    try {
      let outgoingBody = trimmed;
      if (editTarget.e2ee_version === 1) {
        // Encrypted rows stay encrypted: every edit re-encrypts with a fresh
        // content key for all current active devices.
        outgoingBody = await encryptText({
          conversationId,
          otherUserId: otherUser.id,
          plaintext: trimmed,
        });
      }
      const savedRaw = await editMessage(createClient(), editTarget.id, outgoingBody);
      let saved: ChatMessage;
      if (editTarget.e2ee_version === 1) {
        primeDecryptCache(meId, conversationId, savedRaw.body, trimmed);
        saved = {
          ...savedRaw,
          body: trimmed,
          e2ee_ciphertext: savedRaw.body,
          e2ee_locked: false,
        };
      } else {
        saved = await decryptChatMessage(meId, savedRaw);
      }
      if (!mountedRef.current) return;
      setMessages((prev) => {
        const withReplies = prev.map((row) =>
          row.reply_to_id === saved.id
            ? {
                ...row,
                reply_body: saved.deleted_at ? null : saved.body || null,
                reply_e2ee_version: saved.deleted_at ? 0 : saved.e2ee_version,
                reply_kind: saved.kind,
                reply_deleted: Boolean(saved.deleted_at),
              }
            : row,
        );
        return mergeServerMessages(withReplies, [saved], meId);
      });
      const restoredDraft = previousDraftRef.current;
      previousDraftRef.current = "";
      setEditTarget(null);
      setBody(restoredDraft);
      setComposerError(null);
      focusComposer();
    } catch (error) {
      if (mountedRef.current) {
        setComposerError(
          isE2eeError(error) ? t(e2eeErrorKey(error)) : t("chat.editError"),
        );
      }
    } finally {
      if (mountedRef.current) setSavingEdit(false);
    }
  }

  function submitMessage() {
    if (savingEdit) return;
    if (editTarget) {
      void saveEdit();
      return;
    }

    const trimmed = body.trim();
    if (trimmed.length > CHAT_BODY_MAX) {
      setComposerError(t("chat.tooLong"));
      return;
    }

    // Attachment (photo/video) message, with optional caption.
    if (pendingMedia) {
      const media = pendingMedia;
      const clientId = crypto.randomUUID();
      const key = `c:${clientId}`;
      const url = media.url;
      pendingUrlRef.current = null; // ownership transfers to the optimistic bubble
      localUrlsRef.current.add(url);
      const replyFields = buildReplyFields(replyTarget, meId, name);
      const optimistic: LocalMessage = {
        key,
        id: null,
        conversation_id: conversationId,
        sender_id: meId,
        seq: null,
        kind: media.kind,
        body: trimmed,
        e2ee_version: 0,
        e2ee_ciphertext: null,
        e2ee_locked: false,
        client_id: clientId,
        media_path: null,
        media_mime: media.mime,
        media_duration_ms: null,
        media_width: null,
        media_height: null,
        ...replyFields,
        edited_at: null,
        deleted_at: null,
        created_at: new Date().toISOString(),
        reactions: [],
        status: "pending",
        local_order: ++localOrderRef.current,
        local_media_url: url,
        local_media_file: media.file,
      };

      setComposerError(null);
      setBody("");
      setPendingMedia(null);
      setReplyTargetKey(null);
      stopTyping();
      setShowNewPill(false);
      scrollAfterRenderRef.current = "bottom";
      setMessages((prev) => sortLocalMessages([...prev, optimistic]));
      void deliverMessage(optimistic);
      focusComposer();
      return;
    }

    // Plain text message.
    if (!trimmed) return;

    if (!isGroup && encryptionEnabled && e2eeStatus !== "ready") {
      setComposerError(
        t(
          e2eeStatus === "needs_recovery"
            ? "e2ee.errorNeedsRecovery"
            : e2eeStatus === "revoked"
              ? "e2ee.errorDeviceRevoked"
              : "e2ee.errorNotReady",
        ),
      );
      return;
    }

    const clientId = crypto.randomUUID();
    const key = `c:${clientId}`;
    const replyFields = buildReplyFields(replyTarget, meId, name);
    const optimistic: LocalMessage = {
      key,
      id: null,
      conversation_id: conversationId,
      sender_id: meId,
      seq: null,
      kind: "text",
      body: trimmed,
      e2ee_version: !isGroup && encryptionEnabled ? 1 : 0,
      e2ee_ciphertext: null,
      e2ee_locked: false,
      client_id: clientId,
      media_path: null,
      media_mime: null,
      media_duration_ms: null,
      media_width: null,
      media_height: null,
      ...replyFields,
      edited_at: null,
      deleted_at: null,
      created_at: new Date().toISOString(),
      reactions: [],
      status: "pending",
      local_order: ++localOrderRef.current,
    };

    setComposerError(null);
    setBody("");
    setReplyTargetKey(null);
    stopTyping();
    setShowNewPill(false);
    scrollAfterRenderRef.current = "bottom";
    setMessages((prev) => sortLocalMessages([...prev, optimistic]));
    void deliverMessage(optimistic);
    focusComposer();
  }

  const retryMessage = useCallback(
    (key: string) => {
      const target = messagesRef.current.find((row) => row.key === key);
      if (!target || target.status !== "failed") return;
      const pending: LocalMessage = { ...target, status: "pending" };
      setMessages((prev) =>
        prev.map((row) => (row.key === key ? { ...row, status: "pending" } : row)),
      );
      void deliverMessage(pending);
    },
    [deliverMessage],
  );

  function handleBodyChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const value = event.target.value;
    setBody(value);
    if (composerError) setComposerError(null);

    if (editTarget) return;

    if (value.trim().length === 0) {
      stopTyping();
      return;
    }

    const nowMs = Date.now();
    if (nowMs - lastTypingSentRef.current >= CHAT_TYPING_THROTTLE_MS) {
      lastTypingSentRef.current = nowMs;
      typingActiveRef.current = true;
      sendTypingSignal(true);
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Escape") {
      if (editTarget) {
        event.preventDefault();
        cancelEdit();
        return;
      }
      if (replyTargetKey) {
        event.preventDefault();
        setReplyTargetKey(null);
        return;
      }
    }

    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    submitMessage();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitMessage();
  }

  // Grow the composer with the draft, up to about five lines.
  useIsoLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, 128);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > 128 ? "auto" : "hidden";
  }, [body, editTarget, pendingMedia]);

  function beginReply(message: LocalMessage) {
    if (!message.id) return;
    setActionTargetKey(null);
    setEditTarget(null);
    setReplyTargetKey(message.key);
    setComposerError(null);
    focusComposer();
  }

  function beginEdit(message: LocalMessage) {
    if (!message.id || message.deleted_at) return;
    setActionTargetKey(null);
    setReplyTargetKey(null);
    clearPendingMedia();
    previousDraftRef.current = body;
    setEditTarget({
      key: message.key,
      id: message.id,
      kind: message.kind,
      e2ee_version: message.e2ee_version,
    });
    setBody(message.body);
    setComposerError(null);
    stopTyping();
    focusComposer();
  }

  function cancelEdit() {
    setEditTarget(null);
    setComposerError(null);
    setSavingEdit(false);
    setBody(previousDraftRef.current);
    previousDraftRef.current = "";
    focusComposer();
  }

  function openDeleteSheet(message: LocalMessage) {
    setActionTargetKey(null);
    setDeleteError(null);
    setDeleting(false);
    setDeleteTargetKey(message.key);
  }

  async function confirmDelete(message: LocalMessage) {
    if (!message.id || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const supabase = createClient();
      const tombstone = await deleteMessage(supabase, message.id);
      if (!mountedRef.current) return;
      setMessages((prev) => {
        const withReplies = prev.map((row) =>
          row.reply_to_id === message.id
            ? { ...row, reply_body: null, reply_deleted: true }
            : row,
        );
        return mergeServerMessages(withReplies, [tombstone], meId);
      });
      if (message.media_path) void removeChatMedia(supabase, message.media_path);
      if (editTarget?.id === message.id) {
        setEditTarget(null);
        setBody(previousDraftRef.current);
        previousDraftRef.current = "";
      }
      setDeleting(false);
      setDeleteTargetKey(null);
    } catch {
      if (mountedRef.current) {
        setDeleting(false);
        setDeleteError(t("chat.deleteError"));
      }
    }
  }

  const toggleReactionForMessage = useCallback(
    async (message: LocalMessage, emoji: string): Promise<boolean> => {
      if (!message.id) return false;
      if (reactionBusyRef.current.has(message.id)) return true;
      reactionBusyRef.current.add(message.id);
      try {
        const result = await toggleMessageReaction(createClient(), message.id, emoji);
        if (!mountedRef.current) return true;
        setMessages((prev) =>
          prev.map((row) =>
            row.id === message.id
              ? {
                  ...row,
                  reactions: applyReactionDelta(row.reactions, {
                    user_id: meId,
                    emoji: result ?? emoji,
                    removed: result === null,
                  }),
                }
              : row,
          ),
        );
        return true;
      } catch {
        return false;
      } finally {
        reactionBusyRef.current.delete(message.id);
      }
    },
    [meId],
  );

  const handleChipReaction = useCallback(
    async (message: LocalMessage, emoji: string) => {
      const saved = await toggleReactionForMessage(message, emoji);
      if (!saved) setToast({ id: Date.now(), message: t("chat.reactionError") });
    },
    [toggleReactionForMessage],
  );

  function handlePickAttachment(kind: "image" | "video") {
    setAttachmentOpen(false);
    const input = kind === "image" ? photoInputRef.current : videoInputRef.current;
    input?.click();
  }

  // Location share: ask the browser for the current position, then send a
  // plain-text message with a map link (ChatRichText already linkifies it), so
  // no new message kind or schema change is needed.
  function sendLocationMessage(latitude: number, longitude: number) {
    const lat = latitude.toFixed(5);
    const lng = longitude.toFixed(5);
    const text = t("chat.locationMessage", { lat, lng });
    const clientId = crypto.randomUUID();
    const key = `c:${clientId}`;
    const replyFields = buildReplyFields(replyTarget, meId, name);
    const optimistic: LocalMessage = {
      key,
      id: null,
      conversation_id: conversationId,
      sender_id: meId,
      seq: null,
      kind: "text",
      body: text,
      e2ee_version: !isGroup && encryptionEnabled ? 1 : 0,
      e2ee_ciphertext: null,
      e2ee_locked: false,
      client_id: clientId,
      media_path: null,
      media_mime: null,
      media_duration_ms: null,
      media_width: null,
      media_height: null,
      ...replyFields,
      edited_at: null,
      deleted_at: null,
      created_at: new Date().toISOString(),
      reactions: [],
      status: "pending",
      local_order: ++localOrderRef.current,
    };

    setComposerError(null);
    setReplyTargetKey(null);
    stopTyping();
    setShowNewPill(false);
    scrollAfterRenderRef.current = "bottom";
    setMessages((prev) => sortLocalMessages([...prev, optimistic]));
    void deliverMessage(optimistic);
    focusComposer();
  }

  function handlePickLocation() {
    setAttachmentOpen(false);
    if (locationPending) return;
    setComposerError(null);

    if (!isGroup && encryptionEnabled && e2eeStatus !== "ready") {
      setComposerError(
        t(
          e2eeStatus === "needs_recovery"
            ? "e2ee.errorNeedsRecovery"
            : e2eeStatus === "revoked"
              ? "e2ee.errorDeviceRevoked"
              : "e2ee.errorNotReady",
        ),
      );
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setComposerError(t("chat.locationUnsupported"));
      return;
    }

    setLocationPending(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mountedRef.current) return;
        setLocationPending(false);
        sendLocationMessage(position.coords.latitude, position.coords.longitude);
      },
      (error) => {
        if (!mountedRef.current) return;
        setLocationPending(false);
        if (error.code === 1) setComposerError(t("chat.locationDenied"));
        else if (error.code === 3) setComposerError(t("chat.locationTimeout"));
        else setComposerError(t("chat.locationUnavailable"));
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  function applyPickedFile(file: File, expected: "image" | "video") {
    const validation = validateMediaFile(file, expected);
    if (!validation.ok) {
      setComposerError(t(validation.errorKey));
      return;
    }
    if (pendingUrlRef.current) URL.revokeObjectURL(pendingUrlRef.current);
    const url = URL.createObjectURL(file);
    pendingUrlRef.current = url;
    setPendingMedia({ kind: expected, file, url, mime: validation.mime });
    setComposerError(null);
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) applyPickedFile(file, "image");
  }

  function handleVideoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) applyPickedFile(file, "video");
  }

  function removePendingMedia() {
    clearPendingMedia();
    setComposerError(null);
  }

  function handleStartRecording() {
    setComposerError(null);
    setAttachmentOpen(false);
    void startRecording();
  }

  function handleCancelRecording() {
    cancelRecording();
    setComposerError(null);
  }

  async function retryMessages() {
    if (loadingMessagesRef.current) return;
    loadingMessagesRef.current = true;
    setLoadingMessages(true);
    setMessagesFailed(false);
    try {
      const page = await fetchMessagesPage(createClient(), conversationId, null);
      const decodedMessages = isGroup ? page.messages : await decryptChatMessages(meId, page.messages);
      if (!mountedRef.current) return;
      loadedOlderRef.current = 0;
      setMessages((prev) => {
        const localOnly = prev.filter((row) => row.seq === null);
        return sortLocalMessages(mergeServerMessages(localOnly, decodedMessages, meId));
      });
      setHasMore(page.hasMore);
      setLoadOlderFailed(false);
    } catch {
      if (mountedRef.current) setMessagesFailed(true);
    } finally {
      loadingMessagesRef.current = false;
      if (mountedRef.current) setLoadingMessages(false);
    }
  }

  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMore) return;
    const oldest = messagesRef.current.find((row) => row.seq !== null);
    if (!oldest || oldest.seq === null) return;

    // Capture the reading position before the loading row enters the DOM, so
    // prepending computes against the same layout the reader was looking at.
    const beforeEl = scrollRef.current;
    const beforeScroll = beforeEl
      ? { height: beforeEl.scrollHeight, top: beforeEl.scrollTop }
      : null;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setLoadOlderFailed(false);
    try {
      const page = await fetchMessagesPage(createClient(), conversationId, oldest.seq);
      const decodedMessages = isGroup ? page.messages : await decryptChatMessages(meId, page.messages);
      if (!mountedRef.current) return;

      preserveScrollRef.current = beforeScroll;
      loadedOlderRef.current += 1;
      setMessages((prev) => mergeServerMessages(prev, decodedMessages, meId));
      setHasMore(page.hasMore);
    } catch {
      preserveScrollRef.current = null;
      if (mountedRef.current) setLoadOlderFailed(true);
    } finally {
      loadingOlderRef.current = false;
      if (mountedRef.current) setLoadingOlder(false);
    }
  }, [conversationId, hasMore, isGroup, meId]);

  // Build the day separators for the messages currently on screen.
  const timeline = useMemo(() => {
    const items: Array<
      { type: "day"; key: string; label: string } | { type: "message"; message: LocalMessage }
    > = [];
    let lastDay = "";
    for (const message of messages) {
      const day = dayKey(message.created_at, displayTimeZone);
      if (day && day !== lastDay) {
        lastDay = day;
        items.push({
          type: "day",
          key: `day:${day}`,
          label: formatDayLabel(
            message.created_at,
            now,
            t("chat.dayToday"),
            t("chat.dayYesterday"),
            displayTimeZone,
          ),
        });
      }
      items.push({ type: "message", message });
    }
    return items;
  }, [messages, now, displayTimeZone]);

  const quotesById = useMemo(() => {
    const map = new Map<string, LocalMessage>();
    for (const row of messages) {
      if (row.id) map.set(row.id, row);
    }
    for (const [id, row] of Object.entries(quotedCache)) {
      if (!map.has(id)) map.set(id, row);
    }
    return map;
  }, [messages, quotedCache]);

  const openMessageOptions = useCallback((key: string) => {
    setActionTargetKey(key);
  }, []);

  const openImage = useCallback((url: string) => {
    setViewerUrl(url);
  }, []);
  const nearLimit = body.length >= CHAT_BODY_MAX - CHAT_COUNTER_THRESHOLD;
  const hasDraftContent = body.trim().length > 0 || pendingMedia !== null;
  const showSendControls = editTarget !== null || hasDraftContent;
  const composerPlaceholder =
    pendingMedia || (editTarget && editTarget.kind !== "text")
      ? t("chat.captionPlaceholder")
      : t("chat.composerPlaceholder");
  const composerLabel = t("chat.composerLabel", { name });

  const replyName = replyTarget
    ? replyTarget.sender_id === meId
      ? t("chat.youName")
      : replyTarget.sender_display_name ||
        replyTarget.sender_username ||
        userNameFor(replyTarget.sender_id)
    : name;
  const replyPreviewText = replyTarget
    ? replyTarget.deleted_at
      ? t("chat.replyDeleted")
      : replyTarget.e2ee_locked
        ? t("chat.replyEncryptedLocked")
        : messagePreviewText(replyTarget.kind, replyTarget.body) || t("chat.replyUnavailable")
    : "";

  return (
    <>
      <PushedScreen
        title={name}
        fallbackHref="/chats"
        fullHeight
        header={({ goBack }) => (
          <header
            data-e2ee-status={e2eeStatus}
            className="glass-bar z-20 shrink-0 border-b"
          >
            <div className={cn("relative flex h-14 items-center gap-2 pl-14", isGroup ? "pr-14" : "pr-3")}>
              <button
                type="button"
                onClick={goBack}
                aria-label={t("a11y.back")}
                className="press absolute top-1/2 left-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-foreground hover:bg-surface"
              >
                <ArrowLeftIcon className="h-5 w-5" />
              </button>
              <Avatar
                username={isGroup ? `group-${conversationId}` : otherUser.username}
                displayName={name}
                avatarUrl={isGroup ? groupAvatarUrl : otherUser.avatar_url}
                size={36}
              />
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-[15px] leading-tight font-bold tracking-tight text-foreground">
                  {name}
                </h1>
                <p
                  data-typing={typing ? "true" : "false"}
                  className={cn(
                    "text-xs leading-tight text-muted",
                    typing || isGroup ? "truncate" : "min-w-0",
                  )}
                >
                  {typing ? (
                    typingLabel
                  ) : isGroup ? (
                    t(
                      (members.length > 0 ? members.length : memberCountState) === 1
                        ? "group.memberCountOne"
                        : "group.memberCount",
                      {
                        count: members.length > 0 ? members.length : memberCountState,
                      },
                    )
                  ) : otherPresence.known && otherPresence.label ? (
                    <span
                      data-presence={otherPresence.online ? "online" : "offline"}
                      data-presence-user={otherUser.id}
                      className="flex min-w-0 items-center gap-1.5"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          otherPresence.online ? "bg-success" : "bg-muted/60",
                        )}
                      />
                      <span className="truncate">
                        {t("presence.statusHandle", {
                          status: otherPresence.label,
                          handle: t("post.handle", { username: otherUser.username }),
                        })}
                      </span>
                    </span>
                  ) : (
                    <span className="block truncate">
                      {t("post.handle", { username: otherUser.username })}
                    </span>
                  )}
                </p>
              </div>
              {isGroup ? (
                <button
                  type="button"
                  onClick={() => setInfoOpen(true)}
                  aria-label={t("group.infoAria", { name })}
                  data-group-info="true"
                  className="press absolute top-1/2 right-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground"
                >
                  <UsersIcon className="h-5 w-5" />
                </button>
              ) : null}
            </div>
          </header>
        )}
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-live="polite"
            aria-label={t("chat.messagesAria")}
            data-chat-scroll="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
          >
            {messagesFailed && messages.length === 0 ? (
              loadingMessages ? (
                <div aria-busy="true">
                  <span role="status" className="sr-only">
                    {t("chat.loadingMessages")}
                  </span>
                  <MessageListSkeleton />
                </div>
              ) : (
                <section className="flex min-h-full flex-col items-center justify-center px-5 py-12 text-center">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
                    <ChatIcon className="h-9 w-9" />
                  </div>
                  <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">
                    {t("chat.loadErrorTitle")}
                  </h2>
                  <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
                    {t("chat.loadErrorBody")}
                  </p>
                  <div className="mt-6 w-full max-w-xs">
                    <ActionButton onClick={() => void retryMessages()}>
                      {t("feed.retry")}
                    </ActionButton>
                  </div>
                </section>
              )
            ) : messages.length === 0 ? (
              <section className="flex min-h-full flex-col items-center justify-center px-8 py-12 text-center">
                <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <ChatIcon className="h-9 w-9" />
                </div>
                <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">
                  {t("chat.emptyTitle")}
                </h2>
                <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
                  {isGroup
                    ? t("chat.groupEmptyBody", { name })
                    : t("chat.emptyBody", { name })}
                </p>
              </section>
            ) : (
              <>
                {loadingOlder ? (
                  <div aria-busy="true" className="flex flex-col gap-2">
                    <span role="status" className="sr-only">
                      {t("chat.loadingOlder")}
                    </span>
                    <MessageSkeleton mine={false} width="w-2/3" />
                    <MessageSkeleton mine={true} width="w-1/2" />
                    <MessageSkeleton mine={false} width="w-3/5" />
                  </div>
                ) : loadOlderFailed ? (
                  <div className="flex flex-col items-center gap-2 px-6 py-3 text-center">
                    <p className="text-sm text-muted">{t("chat.loadOlderError")}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setLoadOlderFailed(false);
                        void loadOlder();
                      }}
                      className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
                    >
                      {t("feed.retry")}
                    </button>
                  </div>
                ) : hasMore ? (
                  <div className="flex justify-center py-2">
                    <button
                      type="button"
                      onClick={() => void loadOlder()}
                      data-load-older="true"
                      className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
                    >
                      {t("chat.loadOlder")}
                    </button>
                  </div>
                ) : null}

                <div className="flex flex-col gap-2">
                  {timeline.map((item) =>
                    item.type === "day" ? (
                      <div key={item.key} className="flex justify-center py-1.5">
                        <span className="rounded-full bg-surface px-3 py-1 text-[11px] font-medium text-muted">
                          {item.label}
                        </span>
                      </div>
                    ) : (
                      <MessageRow
                        key={item.message.key}
                        message={item.message}
                        meId={meId}
                        isGroup={isGroup}
                        senderName={senderNameForMessage(item.message)}
                        otherName={isGroup ? senderNameForMessage(item.message) : name}
                        replyName={
                          item.message.reply_sender_name
                            ? item.message.reply_sender_name
                            : item.message.reply_sender_id === meId
                              ? t("chat.youName")
                              : item.message.reply_sender_id
                                ? userNameFor(item.message.reply_sender_id)
                                : name
                        }
                        quotedMessage={
                          item.message.reply_to_id
                            ? (quotesById.get(item.message.reply_to_id) ?? null)
                            : null
                        }
                        readThreshold={readThreshold}
                        displayTimeZone={displayTimeZone}
                        decryptSettled={decryptSettled}
                        onOpenOptions={openMessageOptions}
                        onRetry={retryMessage}
                        onReaction={handleChipReaction}
                        onOpenImage={openImage}
                      />
                    ),
                  )}
                </div>
              </>
            )}
          </div>

          {showNewPill ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
              <button
                type="button"
                onClick={jumpToBottom}
                data-new-message-pill="true"
                className="press pill-in glass-panel pointer-events-auto inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-foreground hover:bg-surface"
              >
                <ArrowDownIcon className="h-4 w-4" />
                {t("chat.newMessage")}
              </button>
            </div>
          ) : null}
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="glass-composer shrink-0 border-t px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
        >
          <input
            ref={photoInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-chat-photo-input="true"
            onChange={handlePhotoChange}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept={VIDEO_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-chat-video-input="true"
            onChange={handleVideoChange}
          />

          {editTarget ? (
            <div
              data-composer-mode="edit"
              className="mb-2 flex items-center gap-2 rounded-2xl bg-surface px-3 py-1.5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <PencilIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-foreground">
                  {t("chat.editing")}
                </p>
                <p className="truncate text-xs text-muted">
                  {messagePreviewText(editTarget.kind, body) || t("chat.editEmpty")}
                </p>
              </div>
              <button
                type="button"
                onClick={cancelEdit}
                disabled={savingEdit}
                aria-label={t("chat.cancelEdit")}
                data-cancel-edit="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-background hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>
          ) : replyTarget ? (
            <div
              data-composer-mode="reply"
              className="mb-2 flex items-center gap-2 rounded-2xl bg-surface px-3 py-1.5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <ReplyIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-foreground">
                  {t("chat.replyTo", { name: replyName })}
                </p>
                <p className="truncate text-xs text-muted" data-reply-preview="true">
                  {replyPreviewText}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTargetKey(null)}
                aria-label={t("chat.cancelReply")}
                data-cancel-reply="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-background hover:text-foreground"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>
          ) : null}

          {pendingMedia ? (
            <div
              data-pending-attachment={pendingMedia.kind}
              className="mb-2 flex items-center gap-3 rounded-2xl bg-surface p-2"
            >
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-viewer">
                {pendingMedia.kind === "image" ? (
                  <img
                    src={pendingMedia.url}
                    alt={t("chat.attachedPhoto")}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <video
                    src={pendingMedia.url}
                    muted
                    playsInline
                    aria-label={t("chat.attachedVideo")}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-foreground">
                  {pendingMedia.kind === "image"
                    ? t("chat.attachedPhoto")
                    : t("chat.attachedVideo")}
                </p>
                <p className="truncate text-xs text-muted">{pendingMedia.file.name}</p>
              </div>
              <button
                type="button"
                onClick={removePendingMedia}
                aria-label={t("chat.removeAttachment")}
                data-remove-attachment="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-background hover:text-foreground"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>
          ) : null}

          {locationPending ? (
            <div
              role="status"
              data-location-pending="true"
              className="mb-2 flex min-h-12 items-center gap-2 rounded-2xl bg-surface px-3 py-2 text-sm font-medium text-muted"
            >
              <span
                aria-hidden="true"
                className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent motion-reduce:hidden"
              />
              {t("chat.locationLoading")}
            </div>
          ) : null}

          {composerError ? (
            <FormMessage tone="error" className="mb-2">
              {composerError}
            </FormMessage>
          ) : null}

          {recording ? (
            <div
              data-recording="true"
              className="flex min-h-12 items-center gap-2 rounded-2xl bg-surface px-2 py-1"
            >
              <button
                type="button"
                onClick={handleCancelRecording}
                aria-label={t("chat.cancelRecording")}
                data-cancel-recording="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-background hover:text-foreground"
              >
                <XIcon className="h-5 w-5" />
              </button>
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-danger motion-reduce:animate-none"
              />
              <span
                role="timer"
                className="min-w-0 flex-1 truncate text-sm font-medium tabular-nums text-foreground"
              >
                {t("chat.recording", { time: formatDuration(recordingElapsedMs) })}
              </span>
              <button
                type="button"
                onClick={stopRecording}
                aria-label={t("chat.stopRecording")}
                data-stop-recording="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full glass-primary text-primary-foreground"
              >
                <SendIcon className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => setAttachmentOpen(true)}
                disabled={editTarget !== null || pendingMedia !== null || savingEdit || locationPending}
                aria-label={t("chat.attach")}
                data-attach-button="true"
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                <PlusIcon className="h-6 w-6" />
              </button>
              <label htmlFor="chat-message" className="sr-only">
                {composerLabel}
              </label>
              <textarea
                ref={textareaRef}
                id="chat-message"
                value={body}
                onChange={handleBodyChange}
                onKeyDown={handleKeyDown}
                placeholder={composerPlaceholder}
                maxLength={CHAT_BODY_MAX}
                rows={1}
                disabled={savingEdit}
                enterKeyHint={editTarget ? "done" : "send"}
                autoComplete="off"
                className="glass-field max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-2xl border px-4 py-2.5 text-base leading-snug text-foreground placeholder:text-muted focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
              />
              {showSendControls ? (
                <button
                  type="submit"
                  disabled={savingEdit}
                  aria-label={editTarget ? t("chat.saveEdit") : t("chat.send")}
                  aria-busy={savingEdit || undefined}
                  data-send-message={editTarget ? "save" : "send"}
                  className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full glass-primary text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingEdit ? (
                    <span
                      aria-hidden="true"
                      className="h-5 w-5 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent motion-reduce:hidden"
                    />
                  ) : editTarget ? (
                    <CheckIcon className="h-5 w-5" />
                  ) : (
                    <SendIcon className="h-5 w-5" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  aria-label={t("chat.recordVoice")}
                  data-record-voice="true"
                  className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full glass-primary text-primary-foreground"
                >
                  <MicIcon className="h-5 w-5" />
                </button>
              )}
            </div>
          )}

          {nearLimit ? (
            <div className="mt-1 flex justify-end pr-1">
              <span
                className={cn(
                  "text-[11px] tabular-nums",
                  body.length >= CHAT_BODY_MAX ? "text-danger" : "text-muted",
                )}
              >
                {t("chat.charCount", { count: body.length, max: CHAT_BODY_MAX })}
              </span>
            </div>
          ) : null}
        </form>
      </PushedScreen>

      <AttachmentSheet
        open={attachmentOpen}
        onClose={() => setAttachmentOpen(false)}
        onPick={handlePickAttachment}
        onPickLocation={handlePickLocation}
      />

      <MessageActionSheet
        target={actionTarget}
        meId={meId}
        onClose={() => setActionTargetKey(null)}
        onReply={beginReply}
        onEdit={beginEdit}
        onDelete={openDeleteSheet}
        onToggleReaction={toggleReactionForMessage}
      />

      <DeleteMessageSheet
        target={deleteTarget}
        busy={deleting}
        error={deleteError}
        onClose={() => {
          if (deleting) return;
          setDeleteTargetKey(null);
          setDeleteError(null);
        }}
        onConfirm={(message) => void confirmDelete(message)}
      />

      {isGroup ? (
        <GroupInfoSheet
          open={infoOpen}
          onClose={() => setInfoOpen(false)}
          conversationId={conversationId}
          meId={meId}
          title={groupName}
          avatarUrl={groupAvatarUrl}
          members={members}
          myRole={role}
          onRefresh={refreshGroupState}
          onTitleChange={setGroupTitle}
          onLeft={() => {
            setInfoOpen(false);
            router.replace("/chats");
          }}
        />
      ) : null}

      {viewerUrl ? (
        <ChatImageViewer url={viewerUrl} name={name} onClose={() => setViewerUrl(null)} />
      ) : null}

      {toast ? (
        <Toast key={toast.id} message={toast.message} onDismiss={() => setToast(null)} />
      ) : null}
    </>
  );
}
