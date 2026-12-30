"use client";

import Link from "next/link";
import { memo, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { PostMedia } from "@/components/feed/post-media";
import {
  CommentIcon,
  HeartIcon,
  MoreIcon,
  RepostIcon,
  ShareIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { formatPostTime } from "@/lib/feed/time";
import type { FeedPost } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface PostRowProps {
  post: FeedPost;
  now: number;
  isMe: boolean;
  likePending: boolean;
  repostPending: boolean;
  onToggleLike: (postId: string) => void;
  onToggleRepost: (postId: string) => void;
  onOpenComments: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onMore: (post: FeedPost) => void;
  /** Render inside a repost card: no row border/padding. */
  embedded?: boolean;
}

/**
 * Flat feed row: avatar, bold name, muted @username and time, plain-text body,
 * optional rounded media. Like, comment, repost and share actions.
 * "..." only on my own posts.
 */
export const PostRow = memo(function PostRow({
  post,
  now,
  isMe,
  likePending,
  repostPending,
  onToggleLike,
  onToggleRepost,
  onOpenComments,
  onShare,
  onMore,
  embedded = false,
}: PostRowProps) {
  const [popping, setPopping] = useState(false);
  const liked = post.liked_by_me;
  const reposted = post.reposted_by_me;
  const displayName = post.display_name || post.username;
  const profileHref = post.username ? `/u/${encodeURIComponent(post.username)}` : null;

  return (
    <article
      data-post-id={post.id}
      className={cn(
        "flex gap-3",
        embedded ? "min-w-0" : "border-b border-border/60 px-4 py-3.5",
      )}
    >
      {profileHref ? (
        <Link
          href={profileHref}
          aria-label={t("feed.openUserProfile", { name: displayName })}
          className="press block h-fit shrink-0 rounded-full"
        >
          <Avatar
            username={post.username}
            displayName={displayName}
            avatarUrl={post.avatar_url}
            size={40}
          />
        </Link>
      ) : (
        <Avatar
          username={post.username}
          displayName={displayName}
          avatarUrl={post.avatar_url}
          size={40}
        />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pt-0.5">
            {profileHref ? (
              <Link
                href={profileHref}
                className="flex min-w-0 items-baseline gap-x-1.5 rounded-md hover:underline"
              >
                <span className="truncate text-[15px] leading-tight font-semibold text-foreground">
                  {displayName}
                </span>
                {post.username ? (
                  <span className="truncate text-[13px] leading-tight text-muted">
                    {t("post.handle", { username: post.username })}
                  </span>
                ) : null}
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
              dateTime={post.created_at}
              suppressHydrationWarning
              className="shrink-0 text-[13px] leading-tight text-muted"
            >
              {formatPostTime(post.created_at, now)}
            </time>
          </div>

          {isMe ? (
            <button
              type="button"
              onClick={() => onMore(post)}
              aria-label={t("post.moreOptions")}
              className="press -mt-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface"
            >
              <MoreIcon className="h-5 w-5" />
            </button>
          ) : null}
        </div>

        {post.body ? (
          <p className="mt-1 text-[15px] leading-snug break-words whitespace-pre-wrap text-foreground">
            {post.body}
          </p>
        ) : null}

        <PostMedia media={post.media} authorName={displayName} />

        <div className="-ml-2 mt-1.5 flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setPopping(true);
              onToggleLike(post.id);
            }}
            disabled={likePending}
            aria-pressed={liked}
            aria-busy={likePending || undefined}
            aria-label={t(liked ? "post.unlike" : "post.like")}
            className={cn(
              "press inline-flex h-11 items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums disabled:cursor-default",
              liked ? "text-danger" : "text-muted hover:text-foreground",
            )}
          >
            <HeartIcon
              className={cn("h-[22px] w-[22px]", popping ? "like-pop" : undefined)}
              fill={liked ? "currentColor" : "none"}
              onAnimationEnd={() => setPopping(false)}
            />
            <span>{post.like_count}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(post)}
            aria-label={t("post.commentsLabel", { count: post.comment_count })}
            className="press inline-flex h-11 items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums text-muted hover:text-foreground"
          >
            <CommentIcon className="h-[22px] w-[22px]" />
            <span>{post.comment_count}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleRepost(post.id)}
            disabled={repostPending}
            aria-pressed={reposted}
            aria-busy={repostPending || undefined}
            aria-label={t(reposted ? "post.unrepost" : "post.repost")}
            className={cn(
              "press inline-flex h-11 items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums disabled:cursor-default",
              reposted ? "text-success" : "text-muted hover:text-foreground",
            )}
          >
            <RepostIcon className="h-[22px] w-[22px]" />
            <span>{post.repost_count}</span>
          </button>

          <button
            type="button"
            onClick={() => onShare(post)}
            aria-label={t("post.share")}
            className="press inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground"
          >
            <ShareIcon className="h-[21px] w-[21px]" />
          </button>
        </div>
      </div>
    </article>
  );
});
