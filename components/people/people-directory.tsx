"use client";

import Link from "next/link";
import { useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ScreenHeader } from "@/components/app/screen-header";
import { ChatEntryButton } from "@/components/chat/chat-entry-button";
import { ChatHeaderButton } from "@/components/chat/chat-header-button";
import { NotificationButton } from "@/components/push/notification-button";
import { FollowButton } from "@/components/social/follow-button";
import { ActionButton } from "@/components/ui/action-button";
import { ChevronRightIcon, UsersIcon } from "@/components/ui/icons";
import type { FeedProfile } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface PeopleDirectoryProps {
  meId: string;
  initialProfiles: FeedProfile[];
  initialFollowingIds: string[];
  initialFailed: boolean;
}

function PeopleSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <div
          key={index}
          className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3"
        >
          <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
          <div className="min-w-0 flex-1">
            <div className="h-3.5 w-28 rounded-full bg-surface" />
            <div className="mt-2 h-3 w-20 rounded-full bg-surface" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * People directory: every profile with avatar, name, @username and bio. Tapping
 * a row opens the pushed /u/[username] profile screen. Initial data comes from
 * the server; Retry refetches in the browser.
 */
export function PeopleDirectory({
  meId,
  initialProfiles,
  initialFollowingIds,
  initialFailed,
}: PeopleDirectoryProps) {
  const [profiles, setProfiles] = useState<FeedProfile[]>(initialProfiles);
  const [failed, setFailed] = useState(initialFailed);
  const [retrying, setRetrying] = useState(false);
  const [followingIds, setFollowingIds] = useState<Set<string>>(
    () => new Set(initialFollowingIds),
  );

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setFailed(false);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, bio")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      const rows = (data ?? []) as {
        id: string;
        username: string | null;
        display_name: string | null;
        avatar_url: string | null;
        bio: string | null;
      }[];
      setProfiles(
        rows.map((row) => ({
          id: row.id,
          username: row.username ?? "",
          display_name: row.display_name ?? "",
          avatar_url: row.avatar_url,
          bio: row.bio,
        })),
      );
    } catch {
      setFailed(true);
    } finally {
      setRetrying(false);
    }
  }

  const isEmpty = profiles.length === 0;

  return (
    <main className="flex flex-1 flex-col pb-[calc(6rem_+_env(safe-area-inset-bottom))]">
      <ScreenHeader
        title={t("nav.people")}
        right={
          <div className="flex items-center gap-0.5">
            <NotificationButton />
            <ChatHeaderButton />
          </div>
        }
      />

      {failed && isEmpty ? (
        retrying ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("feed.loadingMore")}
            </span>
            <PeopleSkeleton />
          </div>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
              <UsersIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("people.loadErrorTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("people.loadErrorBody")}
            </p>
            <div className="mt-6 w-full max-w-xs">
              <ActionButton onClick={retry}>{t("feed.retry")}</ActionButton>
            </div>
          </section>
        )
      ) : isEmpty ? (
        <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
            <UsersIcon className="h-9 w-9" />
          </div>
          <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
            {t("people.emptyTitle")}
          </h1>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
            {t("people.emptyBody")}
          </p>
        </section>
      ) : (
        <section aria-label={t("nav.people")} className="flex flex-col">
          {profiles.map((profile) => {
            const name = profile.display_name || profile.username;
            return (
              <div
                key={profile.id}
                className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3 hover:bg-surface/60"
              >
                <Link
                  href={`/u/${profile.username}`}
                  className="press flex min-w-0 flex-1 items-center gap-3"
                >
                  <Avatar
                    username={profile.username}
                    displayName={name}
                    avatarUrl={profile.avatar_url}
                    size={44}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[15px] font-semibold text-foreground">
                        {name}
                      </span>
                      {profile.id === meId ? (
                        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                          {t("people.you")}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-[13px] leading-snug text-muted">
                      {t("post.handle", { username: profile.username })}
                    </p>
                    {profile.bio ? (
                      <p className="mt-0.5 line-clamp-1 text-[13px] leading-snug text-muted">
                        {profile.bio}
                      </p>
                    ) : null}
                  </div>
                  {profile.id === meId ? (
                    <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
                  ) : null}
                </Link>
                {profile.id === meId ? null : (
                  <>
                    <ChatEntryButton targetId={profile.id} targetName={name} />
                    <FollowButton
                      meId={meId}
                      targetId={profile.id}
                      displayName={name}
                      initialFollowing={followingIds.has(profile.id)}
                      size="sm"
                      onChange={(following) => {
                        setFollowingIds((prev) => {
                          const next = new Set(prev);
                          if (following) next.add(profile.id);
                          else next.delete(profile.id);
                          return next;
                        });
                      }}
                    />
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}
