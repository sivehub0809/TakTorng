"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { LogoutButton } from "@/components/auth/logout-button";
import { EditProfileSheet } from "@/components/profile/edit-profile-sheet";
import { ProfilePosts } from "@/components/profile/profile-posts";
import { PencilIcon } from "@/components/ui/icons";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface ProfileScreenProps {
  profile: FeedProfile;
  viewer: FeedUser;
  initialPosts: FeedPost[];
  initialHasMore: boolean;
  initialFailed: boolean;
  /** True on the /profile tab (edit + log out). Public /u screens pass false. */
  editable?: boolean;
}

/**
 * Profile header (avatar, name, @username, bio, actions) followed by the
 * author's posts. On my own profile the edit sheet updates the header live
 * and refreshes the server data; the post list picks up the new name/photo
 * immediately.
 */
export function ProfileScreen({
  profile: initialProfile,
  viewer,
  initialPosts,
  initialHasMore,
  initialFailed,
  editable = false,
}: ProfileScreenProps) {
  const router = useRouter();
  const [profile, setProfile] = useState<FeedProfile>(initialProfile);
  const [editOpen, setEditOpen] = useState(false);

  const me: FeedUser =
    viewer.id === profile.id
      ? {
          id: profile.id,
          username: profile.username,
          display_name: profile.display_name,
          avatar_url: profile.avatar_url,
        }
      : viewer;

  const name = profile.display_name || profile.username;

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
        {profile.bio ? (
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed break-words whitespace-pre-wrap text-muted">
            {profile.bio}
          </p>
        ) : editable ? (
          <p className="mt-2 text-sm text-muted">{t("profile.noBio")}</p>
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
