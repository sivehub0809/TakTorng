import Link from "next/link";

import { Avatar } from "@/components/app/avatar";
import { Logo } from "@/components/logo";
import { cn } from "@/lib/cn";
import type { FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

export type FeedScope = "all" | "following";

interface FeedHeaderProps {
  me: FeedUser;
  scope: FeedScope;
  onScopeChange: (scope: FeedScope) => void;
}

/**
 * Frosted sticky feed header: my avatar opens the profile tab, the logo is
 * centered, and a two-tab switch selects the For you / Following feed.
 */
export function FeedHeader({ me, scope, onScopeChange }: FeedHeaderProps) {
  const tabs: { value: FeedScope; label: string }[] = [
    { value: "all", label: t("feed.tabForYou") },
    { value: "following", label: t("feed.tabFollowing") },
  ];

  return (
    <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur-xl">
      <div className="relative flex h-14 items-center justify-center px-14">
        <Link
          href="/profile"
          aria-label={t("feed.openProfile")}
          className="absolute top-1/2 left-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full"
        >
          <span className="press flex h-11 w-11 items-center justify-center rounded-full">
            <Avatar
              username={me.username}
              displayName={me.display_name}
              avatarUrl={me.avatar_url}
              size={36}
            />
          </span>
        </Link>

        <div className="flex min-w-0 items-center gap-2">
          <Logo size={26} />
          <span className="truncate text-lg font-bold tracking-tight text-foreground">
            {t("app.name")}
          </span>
        </div>
      </div>

      <div className="px-4 pb-2">
        <div
          role="tablist"
          aria-label={t("feed.tabsLabel")}
          className="grid grid-cols-2 gap-1 rounded-full bg-surface p-1"
        >
          {tabs.map(({ value, label }) => {
            const active = scope === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onScopeChange(value)}
                className={cn(
                  "press inline-flex h-11 items-center justify-center rounded-full px-3 text-sm font-semibold",
                  active
                    ? "bg-background text-foreground"
                    : "text-muted hover:text-foreground",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}
