"use client";

import Link from "next/link";
import { useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { PushedScreen } from "@/components/app/pushed-screen";
import { FollowButton } from "@/components/social/follow-button";
import { ActionButton } from "@/components/ui/action-button";
import { UsersIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";
import { fetchFollowList } from "@/lib/social/query";
import type { FollowListUser } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";

interface FollowListProps {
  profileId: string;
  profileName: string;
  kind: "followers" | "following";
  meId: string;
  initialUsers: FollowListUser[];
  initialFailed: boolean;
  fallbackHref: string;
}

function FollowListSkeleton() {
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
          <div className="h-11 w-24 shrink-0 rounded-full bg-surface" />
        </div>
      ))}
    </div>
  );
}

/**
 * Pushed followers / following screen: flat rows with avatar, name, handle,
 * bio and an optimistic Follow button (except on my own row). Initial data is
 * server-rendered; Retry refetches in the browser.
 */
export function FollowList({
  profileId,
  profileName,
  kind,
  meId,
  initialUsers,
  initialFailed,
  fallbackHref,
}: FollowListProps) {
  const [users, setUsers] = useState<FollowListUser[]>(initialUsers);
  const [failed, setFailed] = useState(initialFailed);
  const [retrying, setRetrying] = useState(false);

  const title = t(kind === "followers" ? "social.followersTitle" : "social.followingTitle");
  const listAria = t(kind === "followers" ? "social.followersAria" : "social.followingAria", {
    name: profileName,
  });

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setFailed(false);
    try {
      const supabase = createClient();
      const rows = await fetchFollowList(supabase, profileId, kind, meId);
      setUsers(rows);
    } catch {
      setFailed(true);
    } finally {
      setRetrying(false);
    }
  }

  const isEmpty = users.length === 0;

  return (
    <PushedScreen title={title} fallbackHref={fallbackHref}>
      {failed && isEmpty ? (
        retrying ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("feed.loadingMore")}
            </span>
            <FollowListSkeleton />
          </div>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
              <UsersIcon className="h-9 w-9" />
            </div>
            <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("social.loadErrorTitle")}
            </h2>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("social.loadErrorBody")}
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
          <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">
            {t(kind === "followers" ? "social.noFollowersTitle" : "social.noFollowingTitle")}
          </h2>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
            {t(kind === "followers" ? "social.noFollowersBody" : "social.noFollowingBody")}
          </p>
        </section>
      ) : (
        <section aria-label={listAria} className="flex flex-col">
          {users.map((user) => {
            const name = user.display_name || user.username;
            return (
              <div
                key={user.id}
                className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3"
              >
                <Link
                  href={`/u/${user.username}`}
                  className="press flex min-w-0 flex-1 items-center gap-3"
                >
                  <Avatar
                    username={user.username}
                    displayName={name}
                    avatarUrl={user.avatar_url}
                    size={44}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[15px] font-semibold text-foreground">
                        {name}
                      </span>
                      {user.id === meId ? (
                        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                          {t("people.you")}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-[13px] leading-snug text-muted">
                      {t("post.handle", { username: user.username })}
                    </p>
                    {user.bio ? (
                      <p className="mt-0.5 line-clamp-1 text-[13px] leading-snug text-muted">
                        {user.bio}
                      </p>
                    ) : null}
                  </div>
                </Link>
                {user.id !== meId ? (
                  <FollowButton
                    meId={meId}
                    targetId={user.id}
                    displayName={name}
                    initialFollowing={user.isFollowing}
                    size="sm"
                  />
                ) : null}
              </div>
            );
          })}
        </section>
      )}
    </PushedScreen>
  );
}
