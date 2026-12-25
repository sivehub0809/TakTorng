"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { LogoutButton } from "@/components/auth/logout-button";
import { ChatEntryButton } from "@/components/chat/chat-entry-button";
import { EditProfileSheet } from "@/components/profile/edit-profile-sheet";
import { ProfilePosts } from "@/components/profile/profile-posts";
import { FollowButton } from "@/components/social/follow-button";
import { PencilIcon } from "@/components/ui/icons";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import type { SocialStats } from "@/lib/social/types";
import { t } from "@/lib/i18n";

interface ProfileScreenProps {
  profile: FeedProfile;
  viewer: FeedUser;
  initialStats: SocialStats;
  initialPosts: FeedPost[];
  initialHasMore: boolean;
  initialFailed: boolean;
  /** True on the /profile tab (edit + log out). Public /u screens pass false. */
  editable?: boolean;
}

/**
 * Profile header (avatar, name, @username, counts, bio, actions) followed by
 * the author's posts. On my own profile the edit sheet updates the header live
 * and refreshes the server data; on other profiles a Follow button updates the
 * follower count optimistically.
 */
export function ProfileScreen({
  profile: initialProfile,
  viewer,
  initialStats,
  initialPosts,
  initialHasMore,
  initialFailed,
  editable = false,
}: ProfileScreenProps) {
  const router = useRouter();
  const [profile, setProfile] = useState<FeedProfile>(initialProfile);
  const [stats, setStats] = useState<SocialStats>(initialStats);
  const [editOpen, setEditOpen] = useState(false);

  const isSelf = viewer.id === profile.id;
  const me: FeedUser = isSelf
    ? {
        id: profile.id,
        username: profile.username,
        display_name: profile.display_name,
        avatar_url: profile.avatar_url,
      }
    : viewer;

  const name = profile.display_name || profile.username;
  const encodedUsername = encodeURIComponent(profile.username);

  return (
    <div className="flex flex-1 flex-col pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <section className="flex flex-col items-center px-6 pt-6 pb-5 text-center">
        <Avatar
          username={profile.username}
          displayName={name}
          avatarUrl={profile.avatar_url}
          size={84}
        />
        <h1 className="mt-3 max-w-full text-xl font-bold tracking-tight break-words text-foreground">
          {name}
        </h1>
        <p className="mt-0.5 text-sm text-muted">
          {t("post.handle", { username: profile.username })}
        </p>
        {!isSelf && stats.followsMe ? (
          <p className="mt-1 text-xs font-medium text-primary">{t("social.followsYou")}</p>
        ) : null}

        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-1">
          <Link
            href={`/u/${encodedUsername}/followers`}
            className="press inline-flex h-11 items-center rounded-full px-2 text-sm text-muted hover:text-foreground"
          >
            {stats.followerCount === 1
              ? t("social.followerCount", { count: 1 })
              : t("social.followersCount", { count: stats.followerCount })}
          </Link>
          <span aria-hidden="true" className="text-sm text-muted">
            ·
          </span>
          <Link
            href={`/u/${encodedUsername}/following`}
            className="press inline-flex h-11 items-center rounded-full px-2 text-sm text-muted hover:text-foreground"
          >
            {t("social.followingCount", { count: stats.followingCount })}
          </Link>
        </div>

        {profile.bio ? (
          <p className="mt-1 max-w-xs text-[15px] leading-relaxed break-words whitespace-pre-wrap text-muted">
            {profile.bio}
          </p>
        ) : editable ? (
          <p className="mt-1 text-sm text-muted">{t("profile.noBio")}</p>
        ) : null}

        {editable ? (
          <div className="mt-4 flex w-full max-w-xs flex-col gap-2">
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="press inline-flex h-12 w-full items-center justify-center gap-2 rounded-full border border-border bg-background px-6 text-base font-semibold text-foreground hover:bg-surface"
            >
              <PencilIcon className="h-5 w-5" />
              {t("profile.edit")}
            </button>
            <LogoutButton />
          </div>
        ) : !isSelf ? (
          <div className="mt-4 flex w-full max-w-xs items-center gap-2">
            <div className="min-w-0 flex-1">
              <FollowButton
                meId={viewer.id}
                targetId={profile.id}
                displayName={name}
                initialFollowing={stats.isFollowing}
                size="lg"
                onChange={(following) => {
                  setStats((prev) => ({
                    ...prev,
                    isFollowing: following,
                    followerCount: Math.max(
                      0,
                      prev.followerCount + (following ? 1 : -1),
                    ),
                  }));
                }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <ChatEntryButton
                targetId={profile.id}
                targetName={name}
                variant="pill"
              />
            </div>
          </div>
        ) : null}
      </section>

      <div className="flex flex-1 flex-col border-t border-border/60">
        <ProfilePosts
          author={profile}
          me={me}
          initialPosts={initialPosts}
          initialHasMore={initialHasMore}
          initialFailed={initialFailed}
        />
      </div>

      {editable ? (
        <EditProfileSheet
          open={editOpen}
          profile={profile}
          onClose={() => setEditOpen(false)}
          onSaved={(next) => {
            setProfile(next);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
