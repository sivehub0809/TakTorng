"use client";

import { memo, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { CommentIcon, HeartIcon, MoreIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { POST_IMAGES_BUCKET } from "@/lib/feed/constants";
import { publicStorageUrl } from "@/lib/feed/storage";
import { formatPostTime } from "@/lib/feed/time";
import type { FeedPost } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface PostRowProps {
  post: FeedPost;
  now: number;
  isMe: boolean;
  likePending: boolean;
  onToggleLike: (postId: string) => void;
  onOpenComments: (post: FeedPost) => void;
  onMore: (post: FeedPost) => void;
}

/**
 * Flat feed row: avatar, bold name, muted @username and time, plain-text body,
 * optional rounded image with reserved 4:3 space. Like + comment actions.
 * "..." only on my own posts.
 */
export const PostRow = memo(function PostRow({
  post,
  now,
  isMe,
  likePending,
  onToggleLike,
  onOpenComments,
  onMore,
}: PostRowProps) {
  const [popping, setPopping] = useState(false);
  const imageUrl = publicStorageUrl(POST_IMAGES_BUCKET, post.image_path);
  const liked = post.liked_by_me;
  const displayName = post.display_name || post.username;

  return (
    <article className="flex gap-3 border-b border-border/60 px-4 py-3.5">
      <Avatar
        username={post.username}
        displayName={displayName}
        avatarUrl={post.avatar_url}
        size={40}
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pt-0.5">
            <span className="truncate text-[15px] leading-tight font-semibold text-foreground">
              {displayName}
            </span>
            {post.username ? (
              <span className="truncate text-[13px] leading-tight text-muted">
                {t("post.handle", { username: post.username })}
              </span>
            ) : null}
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

        {imageUrl ? (
          <div className="mt-2.5 aspect-[4/3] w-full overflow-hidden rounded-2xl bg-surface">
            <img
              src={imageUrl}
              alt={t("post.imageAlt", { name: displayName })}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="h-full w-full object-cover"
            />
          </div>
        ) : null}

        <div className="-ml-2 mt-1.5 flex items-center gap-1">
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
              "press inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium tabular-nums disabled:cursor-default",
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
            className="press inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium tabular-nums text-muted hover:text-foreground"
          >
            <CommentIcon className="h-[22px] w-[22px]" />
            <span>{post.comment_count}</span>
          </button>
        </div>
      </div>
    </article>
  );
});
