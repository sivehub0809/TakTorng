"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { createPortal } from "react-dom";

import { Avatar } from "@/components/app/avatar";
import { DeleteCommentSheet } from "@/components/feed/delete-comment-sheet";
import { PostMedia } from "@/components/feed/post-media";
import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import {
  ArrowLeftIcon,
  CommentIcon,
  HeartIcon,
  MoreIcon,
  RepostIcon,
  ReplyIcon,
  SendIcon,
  ShareIcon,
  XIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { COMMENT_BODY_MAX } from "@/lib/feed/constants";
import { fetchComments } from "@/lib/feed/query";
import { formatPostTime } from "@/lib/feed/time";
import type { FeedComment, FeedPost, FeedUser } from "@/lib/feed/types";
import { t, type MessageKey } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

const EXIT_MS = 200;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface PostDetailProps {
  /** The post whose comment screen is open, or null when closed. */
  post: FeedPost | null;
  me: FeedUser;
  likePending: boolean;
  repostPending: boolean;
  onToggleLike: (postId: string) => void;
  onToggleRepost: (postId: string) => void;
  onShare: (post: FeedPost) => void;
  onClose: () => void;
  onAdjustCommentCount: (postId: string, delta: number) => void;
  /** Comments loaded on the server for the /p/[id] deep link (skips the fetch). */
  initialComments?: FeedComment[];
  /** Called after the slide-out finishes when `post` becomes null. */
  onClosed?: () => void;
  /** True while a parent-owned share sheet is open (Escape belongs to it). */
  shareOpen?: boolean;
  /** Render in place instead of portaling to body (for the /p/[id] route). */
  inline?: boolean;
}

function CommentsSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex gap-2.5 px-4 py-2.5">
          <div className="h-8 w-8 shrink-0 rounded-full bg-surface" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 pt-0.5">
              <div className="h-3 w-20 rounded-full bg-surface" />
              <div className="h-2.5 w-12 rounded-full bg-surface" />
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="h-3 w-full rounded-full bg-surface" />
              <div className="h-3 w-1/2 rounded-full bg-surface" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Full-screen pushed post screen with the post on top, its comments listed
 * oldest-first with one-level reply threads and a 500-character composer fixed
 * to the bottom. Slides in from the right (transform only, <= 220ms; instant
 * under reduced motion). Like, repost, comment and reply actions are
 * optimistic with rollback and inline errors.
 */
export function PostDetail({
  post,
  me,
  likePending,
  repostPending,
  onToggleLike,
  onToggleRepost,
  onShare,
  onClose,
  onAdjustCommentCount,
  initialComments,
  onClosed,
  shareOpen = false,
  inline = false,
}: PostDetailProps) {
  const [shown, setShown] = useState<FeedPost | null>(post);
  const [rendered, setRendered] = useState(Boolean(post));
  const [closing, setClosing] = useState(false);

  const initialCommentsPostIdRef = useRef<string | null>(
    post && initialComments !== undefined ? post.id : null,
  );

  const [comments, setComments] = useState<FeedComment[]>(() =>
    post && initialComments !== undefined ? initialComments : [],
  );
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsFailed, setCommentsFailed] = useState(false);
  const [retryingComments, setRetryingComments] = useState(false);

  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<FeedComment | null>(null);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<MessageKey | null>(null);
  const [deletingComment, setDeletingComment] = useState<FeedComment | null>(null);
  const [popping, setPopping] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyInputRef = useRef<HTMLTextAreaElement>(null);
  const focusedRef = useRef(false);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const deletingRef = useRef<FeedComment | null>(null);
  const shareOpenRef = useRef(shareOpen);
  const onCloseRef = useRef(onClose);
  const onClosedRef = useRef(onClosed);
  const onAdjustCommentCountRef = useRef(onAdjustCommentCount);
  const commentsBaseRef = useRef(0);
  const titleId = useId();

  onCloseRef.current = onClose;
  onClosedRef.current = onClosed;
  onAdjustCommentCountRef.current = onAdjustCommentCount;
  deletingRef.current = deletingComment;
  shareOpenRef.current = shareOpen;

  // Open: reset and load comments; keep the post visible through the exit.
  useEffect(() => {
    if (!post) return;

    setShown(post);
    setRendered(true);
    setClosing(false);
    setBody("");
    setReplyTo(null);
    setPostError(null);
    setPosting(false);
    setDeletingComment(null);
    setCommentsFailed(false);
    setNow(Date.now());
    commentsBaseRef.current = post.comment_count;

    // Deep-link route: the server already loaded this post's comments.
    if (initialCommentsPostIdRef.current === post.id) {
      setCommentsLoading(false);
      return;
    }

    setComments([]);
    setCommentsLoading(true);

    let cancelled = false;
    fetchComments(createClient(), post.id)
      .then((rows) => {
        if (cancelled) return;
        setComments((prev) => {
          const rowIds = new Set(rows.map((row) => row.id));
          const extra = prev.filter((comment) => !rowIds.has(comment.id));
          return extra.length > 0 ? [...rows, ...extra] : rows;
        });
        setCommentsLoading(false);
        // The list's cached count can be stale (comments added since the feed
        // loaded); reconcile it with what is actually stored.
        const delta = rows.length - commentsBaseRef.current;
        if (delta !== 0) onAdjustCommentCountRef.current(post.id, delta);
      })
      .catch(() => {
        if (cancelled) return;
        setCommentsFailed(true);
        setCommentsLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Only reload when a different post opens; live post updates come via props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id]);

  // Close: keep mounted through the short slide-out, then unmount.
  useEffect(() => {
    if (post || !rendered) return;

    const finish = () => {
      setRendered(false);
      setClosing(false);
      setComments([]);
      setDeletingComment(null);
      setReplyTo(null);
      onClosedRef.current?.();
    };

    if (prefersReducedMotion()) {
      finish();
      return;
    }

    setClosing(true);
    const timer = window.setTimeout(finish, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [post, rendered]);

  // Fresh relative times while open.
  useEffect(() => {
    if (!rendered) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [rendered]);

  // Lock the page behind the screen while it is mounted.
  useEffect(() => {
    if (!rendered) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [rendered]);

  // Move focus into the screen on open, restore it when gone.
  useEffect(() => {
    if (rendered && !closing) {
      if (focusedRef.current) return;
      focusedRef.current = true;
      const active = document.activeElement;
      previouslyFocusedRef.current = active instanceof HTMLElement ? active : null;
      const frame = window.requestAnimationFrame(() => {
        panelRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }

    if (!rendered && focusedRef.current) {
      focusedRef.current = false;
      previouslyFocusedRef.current?.focus?.({ preventScroll: true });
      previouslyFocusedRef.current = null;
    }
  }, [rendered, closing]);

  // Escape goes back (unless the delete-comment or share sheet is on top).
  useEffect(() => {
    if (!rendered || closing) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (deletingRef.current || shareOpenRef.current) return;
      event.preventDefault();
      onCloseRef.current();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [rendered, closing]);

  const current = post ?? shown;
  // Once the list is loaded, its length is the source of truth for the
  // heading so it always matches the comments actually shown.
  const commentsReady = !commentsLoading && !retryingComments && !commentsFailed;
  const shownCommentCount = commentsReady ? comments.length : (current?.comment_count ?? 0);

  function scrollCommentsToBottom() {
    window.requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
  }

  function scrollCommentIntoView(commentId: string) {
    window.requestAnimationFrame(() => {
      const node = scrollRef.current?.querySelector<HTMLElement>(
        `[data-comment-id="${commentId}"]`,
      );
      node?.scrollIntoView({ block: "nearest" });
    });
  }

  async function retryComments() {
    if (!current || retryingComments) return;
    const postId = current.id;
    setRetryingComments(true);
    setCommentsFailed(false);
    try {
      const rows = await fetchComments(createClient(), postId);
      setComments((prev) => {
        const rowIds = new Set(rows.map((row) => row.id));
        const extra = prev.filter((comment) => !rowIds.has(comment.id));
        return extra.length > 0 ? [...rows, ...extra] : rows;
      });
      setCommentsLoading(false);
      const delta = rows.length - commentsBaseRef.current;
      if (delta !== 0) onAdjustCommentCountRef.current(postId, delta);
    } catch {
      setCommentsFailed(true);
    } finally {
      setRetryingComments(false);
    }
  }

  function startReply(comment: FeedComment) {
    setReplyTo(comment);
    setPostError(null);
    window.requestAnimationFrame(() => bodyInputRef.current?.focus());
  }

  function cancelReply() {
    setReplyTo(null);
    setPostError(null);
    bodyInputRef.current?.focus();
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (posting || !current) return;

    const trimmed = body.trim();
    if (!trimmed) return;
    if (trimmed.length > COMMENT_BODY_MAX) {
      setPostError("comments.tooLong");
      return;
    }

    const targetId = current.id;
    const targetParent = replyTo;
    const isReply = Boolean(targetParent);
    const parentId = targetParent?.id ?? null;
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const optimistic: FeedComment = {
      id: tempId,
      post_id: targetId,
      parent_id: parentId,
      author_id: me.id,
      body: trimmed,
      created_at: new Date().toISOString(),
      username: me.username,
      display_name: me.display_name,
      avatar_url: me.avatar_url,
    };

    setPosting(true);
    setPostError(null);
    setBody("");
    setComments((prev) => [...prev, optimistic]);
    onAdjustCommentCount(targetId, 1);
    if (parentId) scrollCommentIntoView(tempId);
    else scrollCommentsToBottom();

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("comments")
        .insert({
          post_id: targetId,
          parent_id: parentId,
          author_id: me.id,
          body: trimmed,
        })
        .select("id, post_id, parent_id, author_id, body, created_at")
        .single();
      if (error || !data) throw error ?? new Error("Comment was not created");

      setComments((prev) =>
        prev.map((comment) =>
          comment.id === tempId
            ? {
                ...comment,
                id: data.id as string,
                parent_id: (data.parent_id as string | null) ?? null,
                body: (data.body as string | null) ?? trimmed,
                created_at: data.created_at as string,
              }
            : comment,
        ),
      );
      if (targetParent) {
        setReplyTo((cur) => (cur?.id === targetParent.id ? null : cur));
      }
    } catch {
      setComments((prev) => prev.filter((comment) => comment.id !== tempId));
      onAdjustCommentCount(targetId, -1);
      setPostError(isReply ? "comments.replyError" : "comments.postError");
      setBody((value) => (value.length === 0 ? trimmed : value));
    } finally {
      setPosting(false);
    }
  }

  async function deleteComment(comment: FeedComment): Promise<boolean> {
    const previous = comments;
    const previousReplyTo = replyTo;
    const removedIds = new Set<string>([comment.id]);
    for (const item of comments) {
      if (item.parent_id === comment.id) removedIds.add(item.id);
    }
    const removedCount = removedIds.size;

    setComments((prev) => prev.filter((item) => !removedIds.has(item.id)));
    onAdjustCommentCount(comment.post_id, -removedCount);
    setReplyTo((cur) => (cur && removedIds.has(cur.id) ? null : cur));

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("comments")
        .delete()
        .eq("id", comment.id)
        .eq("author_id", me.id)
        .select("id");
      if (error) throw error;
      // RLS filters silently: an empty result means nothing was deleted.
      if (!data || data.length === 0) throw new Error("Comment was not deleted");
      return true;
    } catch {
      setComments(previous);
      onAdjustCommentCount(comment.post_id, removedCount);
      if (previousReplyTo && removedIds.has(previousReplyTo.id)) {
        setReplyTo((cur) => cur ?? previousReplyTo);
      }
      return false;
    }
  }

  if (!rendered || !current) return null;

  const state = closing ? "closing" : "open";
  const displayName = current.display_name || current.username;

  const commentIds = new Set(comments.map((comment) => comment.id));
  const repliesByParent = new Map<string, FeedComment[]>();
  for (const comment of comments) {
    if (comment.parent_id && commentIds.has(comment.parent_id)) {
      const list = repliesByParent.get(comment.parent_id) ?? [];
      list.push(comment);
      repliesByParent.set(comment.parent_id, list);
    }
  }
  const topLevelComments = comments.filter(
    (comment) => !comment.parent_id || !commentIds.has(comment.parent_id),
  );
  const deletingReplyCount = deletingComment
    ? (repliesByParent.get(deletingComment.id)?.length ?? 0)
    : 0;

  const replyUsername = replyTo ? replyTo.username || replyTo.display_name : "";
  const composerPlaceholder = replyTo
    ? t("comments.replyPlaceholder", { username: replyUsername })
    : t("comments.placeholder");

  function renderComment(comment: FeedComment, isReply: boolean) {
    const commentName = comment.display_name || comment.username;
    const isTemp = comment.id.startsWith("temp-");
    const canDelete = comment.author_id === me.id && !isTemp;
    return (
      <div
        key={comment.id}
        data-comment-id={comment.id}
        className={cn("flex gap-2.5", isReply ? "py-2 pr-4 pl-3" : "px-4 py-2.5")}
      >
        <Avatar
          username={comment.username}
          displayName={commentName}
          avatarUrl={comment.avatar_url}
          size={isReply ? 24 : 32}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="truncate text-[13px] leading-tight font-semibold text-foreground">
                {commentName}
              </span>
              {comment.username ? (
                <span className="truncate text-[12px] leading-tight text-muted">
                  {t("post.handle", { username: comment.username })}
                </span>
              ) : null}
              <span aria-hidden="true" className="text-[12px] leading-tight text-muted">
                ·
              </span>
              <time
                dateTime={comment.created_at}
                suppressHydrationWarning
                className="shrink-0 text-[12px] leading-tight text-muted"
              >
                {formatPostTime(comment.created_at, now)}
              </time>
            </div>
            {canDelete ? (
              <button
                type="button"
                onClick={() => setDeletingComment(comment)}
                aria-label={t("comments.moreOptions")}
                className="press -my-2.5 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface"
              >
                <MoreIcon className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <p
            className={cn(
              "mt-0.5 leading-snug break-words whitespace-pre-wrap text-foreground",
              isReply ? "text-[14px]" : "text-[15px]",
            )}
          >
            {comment.body}
          </p>
          {!isReply && !isTemp ? (
            <button
              type="button"
              onClick={() => startReply(comment)}
              disabled={posting}
              aria-label={t("comments.replyAria", { name: commentName })}
              className="press -ml-2 mt-0.5 inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-[13px] font-medium text-muted hover:text-foreground disabled:cursor-default disabled:opacity-50"
            >
              <ReplyIcon className="h-4 w-4" />
              {t("comments.reply")}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const content = (
    <section
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-state={state}
      tabIndex={-1}
      className="screen-slide app-surface fixed inset-0 z-40 mx-auto flex h-dvh w-full max-w-md flex-col text-foreground outline-none"
    >
      <header className="glass-bar relative flex h-14 shrink-0 items-center justify-center border-b px-14">
        <button
          type="button"
          onClick={() => onCloseRef.current()}
          aria-label={t("a11y.back")}
          className="press absolute top-1/2 left-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-foreground hover:bg-surface"
        >
          <ArrowLeftIcon className="h-5 w-5" />
        </button>
        <h2 id={titleId} className="truncate text-lg font-bold tracking-tight text-foreground">
          {t("post.screenTitle")}
        </h2>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-contain">
        {/* The post */}
        <article className="border-b border-border/60 px-4 pt-3.5 pb-3">
          <div className="flex gap-3">
            {current.username ? (
              <Link
                href={`/u/${encodeURIComponent(current.username)}`}
                aria-label={t("feed.openUserProfile", { name: displayName })}
                className="press block h-fit shrink-0 rounded-full"
              >
                <Avatar
                  username={current.username}
                  displayName={displayName}
                  avatarUrl={current.avatar_url}
                  size={40}
                />
              </Link>
            ) : (
              <Avatar
                username={current.username}
                displayName={displayName}
                avatarUrl={current.avatar_url}
                size={40}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pt-0.5">
                {current.username ? (
                  <Link
                    href={`/u/${encodeURIComponent(current.username)}`}
                    className="flex min-w-0 items-baseline gap-x-1.5 rounded-md hover:underline"
                  >
                    <span className="truncate text-[15px] leading-tight font-semibold text-foreground">
                      {displayName}
                    </span>
                    <span className="truncate text-[13px] leading-tight text-muted">
                      {t("post.handle", { username: current.username })}
                    </span>
                  </Link>
                ) : (
                  <span className="truncate text-[15px] leading-tight font-semibold text-foreground">
                    {displayName}
                  </span>
                )}
                <span aria-hidden="true" className="text-[13px] leading-tight text-muted">
                  ·
                </span>
                <time
                  dateTime={current.created_at}
                  suppressHydrationWarning
                  className="shrink-0 text-[13px] leading-tight text-muted"
                >
                  {formatPostTime(current.created_at, now)}
                </time>
              </div>

              {current.body ? (
                <p className="mt-1 text-[15px] leading-snug break-words whitespace-pre-wrap text-foreground">
                  {current.body}
                </p>
              ) : null}

              <PostMedia key={current.id} media={current.media} authorName={displayName} />

              <div className="-ml-2 mt-1.5 flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setPopping(true);
                    onToggleLike(current.id);
                  }}
                  disabled={likePending}
                  aria-pressed={current.liked_by_me}
                  aria-busy={likePending || undefined}
                  aria-label={t(current.liked_by_me ? "post.unlike" : "post.like")}
                  className={cn(
                    "press inline-flex h-11 items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums disabled:cursor-default",
                    current.liked_by_me
                      ? "text-danger"
                      : "text-muted hover:text-foreground",
                  )}
                >
                  <HeartIcon
                    className={cn("h-[22px] w-[22px]", popping ? "like-pop" : undefined)}
                    fill={current.liked_by_me ? "currentColor" : "none"}
                    onAnimationEnd={() => setPopping(false)}
                  />
                  <span>{current.like_count}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleRepost(current.id)}
                  disabled={repostPending}
                  aria-pressed={current.reposted_by_me}
                  aria-busy={repostPending || undefined}
                  aria-label={t(current.reposted_by_me ? "post.unrepost" : "post.repost")}
                  className={cn(
                    "press inline-flex h-11 items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums disabled:cursor-default",
                    current.reposted_by_me
                      ? "text-success"
                      : "text-muted hover:text-foreground",
                  )}
                >
                  <RepostIcon className="h-[22px] w-[22px]" />
                  <span>{current.repost_count}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onShare(current)}
                  aria-label={t("post.share")}
                  className="press inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground"
                >
                  <ShareIcon className="h-[21px] w-[21px]" />
                </button>
              </div>
            </div>
          </div>
        </article>

        {/* Comments */}
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <h3 className="text-sm font-semibold text-foreground">
            {t("comments.heading", { count: shownCommentCount })}
          </h3>
        </div>

        {commentsLoading || retryingComments ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("comments.loading")}
            </span>
            <CommentsSkeleton />
          </div>
        ) : commentsFailed ? (
          <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
            <p className="text-sm text-muted">{t("comments.loadError")}</p>
            <div className="w-40">
              <ActionButton
                variant="secondary"
                loading={retryingComments}
                loadingText={t("feed.retrying")}
                onClick={retryComments}
              >
                {t("feed.retry")}
              </ActionButton>
            </div>
          </div>
        ) : comments.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <CommentIcon className="h-7 w-7" />
            </div>
            <p className="mt-3 text-[15px] font-semibold text-foreground">
              {t("comments.emptyTitle")}
            </p>
            <p className="mt-1 text-sm text-muted">{t("comments.emptyBody")}</p>
          </div>
        ) : (
          <div className="pb-2">
            {topLevelComments.map((comment) => {
              const replies = repliesByParent.get(comment.id) ?? [];
              return (
                <div key={comment.id}>
                  {renderComment(comment, false)}
                  {replies.length > 0 ? (
                    <div className="ml-[48px] border-l-2 border-border/60">
                      {replies.map((reply) => renderComment(reply, true))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Comment / reply composer */}
      <form
        onSubmit={submitComment}
        noValidate
        className="glass-composer shrink-0 border-t px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        {postError ? (
          <FormMessage tone="error" className="mb-2">
            {t(postError)}
          </FormMessage>
        ) : null}
        {replyTo ? (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-surface pr-1 pl-3">
            <span className="min-w-0 truncate text-[13px] font-medium text-muted">
              {t("comments.replyingTo", { username: replyUsername })}
            </span>
            <button
              type="button"
              onClick={cancelReply}
              aria-label={t("comments.cancelReply")}
              className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-background hover:text-foreground"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <label htmlFor="comment-body" className="sr-only">
            {composerPlaceholder}
          </label>
          <textarea
            ref={bodyInputRef}
            id="comment-body"
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              if (postError) setPostError(null);
            }}
            placeholder={composerPlaceholder}
            maxLength={COMMENT_BODY_MAX}
            rows={1}
            disabled={posting}
            className="glass-field max-h-28 min-h-11 flex-1 resize-none rounded-2xl border px-4 py-2.5 text-base leading-snug text-foreground placeholder:text-muted focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={posting || body.trim().length === 0}
            aria-label={replyTo ? t("comments.sendReply") : t("comments.send")}
            aria-busy={posting || undefined}
            className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full glass-primary text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            {posting ? (
              <span
                aria-hidden="true"
                className="h-5 w-5 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent motion-reduce:hidden"
              />
            ) : (
              <SendIcon className="h-5 w-5" />
            )}
          </button>
        </div>
        <div className="mt-1 flex justify-end pr-1">
          <span
            className={cn(
              "text-[11px] tabular-nums",
              body.length >= COMMENT_BODY_MAX ? "text-danger" : "text-muted",
            )}
          >
            {t("comments.charCount", { count: body.length, max: COMMENT_BODY_MAX })}
          </span>
        </div>
      </form>

      <DeleteCommentSheet
        comment={deletingComment}
        replyCount={deletingReplyCount}
        onClose={() => setDeletingComment(null)}
        onDelete={deleteComment}
      />
    </section>
  );

  if (inline) return content;
  return createPortal(content, document.body);
}
