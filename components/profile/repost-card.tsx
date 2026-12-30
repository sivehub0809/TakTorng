"use client";

import Link from "next/link";
import { memo } from "react";

import { PostRow } from "@/components/feed/post-row";
import { RepostIcon } from "@/components/ui/icons";
import { formatPostTime } from "@/lib/feed/time";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface RepostCardProps {
  post: FeedPost;
  /** The profile owner whose repost this is. */
  reposter: FeedProfile;
  me: FeedUser;
  now: number;
  likePending: boolean;
  repostPending: boolean;
  onToggleLike: (postId: string) => void;
  onToggleRepost: (postId: string) => void;
  onOpenComments: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onMore: (post: FeedPost) => void;
}

/**
 * One row in a profile's Reposts tab: the reposter's name/account and optional
 * quote/description, followed by the original post in an embedded card.
 */
export const RepostCard = memo(function RepostCard({
  post,
  reposter,
  me,
  now,
  likePending,
  repostPending,
  onToggleLike,
  onToggleRepost,
  onOpenComments,
  onShare,
  onMore,
}: RepostCardProps) {
  const reposterName = reposter.display_name || reposter.username;
  const reposterHref = reposter.username
    ? `/u/${encodeURIComponent(reposter.username)}`
    : null;
  const repostedAt = post.reposted_at ?? post.created_at;

  return (
    <article
      data-repost-card={post.id}
      className="border-b border-border/60 px-4 pt-3.5 pb-4"
    >
      <div className="flex items-center gap-2 text-[13px] leading-tight text-muted">
        <RepostIcon className="h-4 w-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1">
          {reposterHref ? (
            <Link
              href={reposterHref}
              data-repost-reposter="true"
              className="flex min-w-0 items-baseline gap-x-1 rounded-md hover:underline"
            >
              <span className="truncate font-semibold text-foreground">
                {reposterName}
              </span>
              {reposter.username ? (
                <span className="truncate text-muted">
                  {t("post.handle", { username: reposter.username })}
                </span>
              ) : null}
            </Link>
          ) : (
            <span className="truncate font-semibold text-foreground">
              {reposterName}
            </span>
          )}
          <span className="shrink-0">{t("profile.reposted")}</span>
          <span aria-hidden="true">·</span>
          <time
            dateTime={repostedAt}
            suppressHydrationWarning
            className="shrink-0"
          >
            {formatPostTime(repostedAt, now)}
          </time>
        </span>
      </div>

      {post.repost_body ? (
        <p
          data-repost-body="true"
          className="mt-2 text-[15px] leading-snug break-words whitespace-pre-wrap text-foreground"
        >
          {post.repost_body}
        </p>
      ) : null}

      <div className="mt-2.5 rounded-2xl border border-border/70 bg-surface/40 p-3">
        <PostRow
          post={post}
          now={now}
          isMe={post.author_id === me.id}
          likePending={likePending}
          repostPending={repostPending}
          onToggleLike={onToggleLike}
          onToggleRepost={onToggleRepost}
          onOpenComments={onOpenComments}
          onShare={onShare}
          onMore={onMore}
          embedded
        />
      </div>
    </article>
  );
});
