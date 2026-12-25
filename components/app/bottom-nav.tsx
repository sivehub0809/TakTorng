"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useChats } from "@/components/chat/chats-provider";
import { useNotifications } from "@/components/notifications/notifications-provider";
import {
  BellIcon,
  ChatIcon,
  HomeIcon,
  SearchIcon,
  UserIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { t, type MessageKey } from "@/lib/i18n";

interface NavItem {
  href: string;
  label: MessageKey;
  Icon: typeof HomeIcon;
  badge?: "notifications" | "chats";
}

const ITEMS: NavItem[] = [
  { href: "/", label: "nav.feed", Icon: HomeIcon },
  { href: "/search", label: "nav.search", Icon: SearchIcon },
  { href: "/chats", label: "nav.chats", Icon: ChatIcon, badge: "chats" },
  { href: "/notifications", label: "nav.notifications", Icon: BellIcon, badge: "notifications" },
  { href: "/profile", label: "nav.profile", Icon: UserIcon },
];

/** Fixed, frosted bottom tab bar scoped to the max-w-md app frame. */
export function BottomNav() {
  const pathname = usePathname();
  const { unreadCount: notificationUnread } = useNotifications();
  const { unreadCount: chatUnread } = useChats();

  return (
    <nav
      aria-label={t("nav.label")}
      className="fixed bottom-0 left-1/2 z-30 w-full max-w-md -translate-x-1/2 border-t border-border/60 bg-background/85 backdrop-blur-xl"
    >
      <div className="grid grid-cols-5 pb-[env(safe-area-inset-bottom)]">
        {ITEMS.map(({ href, label, Icon, badge }) => {
          const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
          const unread = badge === "notifications" ? notificationUnread : badge === "chats" ? chatUnread : 0;
          const hasUnread = Boolean(badge) && unread > 0;
          const badgeText = unread > 99 ? "99+" : String(unread);
          const ariaLabel = !badge
            ? undefined
            : hasUnread
              ? t(
                  badge === "chats" ? "nav.chatsUnreadAria" : "nav.notificationsUnreadAria",
                  { count: unread },
                )
              : t(label);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              aria-label={ariaLabel}
              className={cn(
                "press flex min-h-14 flex-col items-center justify-center gap-0.5 text-[10px] font-medium",
                active ? "text-primary" : "text-muted",
              )}
            >
              <span className="relative flex h-6 w-6 items-center justify-center">
                <Icon className="h-6 w-6" strokeWidth={active ? 2.1 : 1.8} />
                {hasUnread ? (
                  <span
                    data-unread-badge={badge}
                    aria-hidden="true"
                    className={cn(
                      "absolute -top-1.5 -right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold",
                      badge === "chats"
                        ? "bg-primary text-primary-foreground"
                        : "bg-danger text-danger-foreground",
                    )}
                  >
                    {badgeText}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate px-0.5 leading-none">{t(label)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
