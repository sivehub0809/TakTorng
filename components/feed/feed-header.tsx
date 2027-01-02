import Link from "next/link";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { Avatar } from "@/components/app/avatar";
import { ChatHeaderButton } from "@/components/chat/chat-header-button";
import { Logo } from "@/components/logo";
import { NotificationButton } from "@/components/push/notification-button";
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

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return;
    const target = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
    if (!(target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    const current = tabs.findIndex((tab) => tab.value === scope);
    let next = current;
    if (key === "ArrowRight") next = (current + 1) % tabs.length;
    else if (key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
    else if (key === "Home") next = 0;
    else next = tabs.length - 1;
    onScopeChange(tabs[next].value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons[next]?.focus();
  };

  return (
    <header className="glass-bar sticky top-0 z-20 border-b">
      <div className="relative flex h-14 items-center justify-center px-[6.25rem]">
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

        <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0">
          <NotificationButton />
          <ChatHeaderButton />
        </div>
      </div>

      <div className="flex justify-center px-4 pb-2">
        <div
          role="tablist"
          aria-label={t("feed.tabsLabel")}
          onKeyDown={handleTabKeyDown}
          className="glass-segment grid w-fit grid-cols-2 gap-0.5 rounded-full p-1"
        >
          {tabs.map(({ value, label }) => {
            const active = scope === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                id={`feed-tab-${value}`}
                aria-selected={active}
                aria-controls="feed-panel"
                tabIndex={active ? 0 : -1}
                data-feed-tab={value}
                onClick={() => onScopeChange(value)}
                className={cn(
                  "press inline-flex h-11 items-center justify-center rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap",
                  active
                    ? "glass-segment-active text-foreground"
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
