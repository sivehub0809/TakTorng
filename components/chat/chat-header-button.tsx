"use client";

import Link from "next/link";

import { useChats } from "@/components/chat/chats-provider";
import { ChatIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

/**
 * Top-right app-header entry to Chats, replacing the old bottom-nav tab.
 * Shows the live unread badge and stays a 44 px icon-only link with an
 * accessible name that includes the unread count.
 */
export function ChatHeaderButton() {
  const { unreadCount } = useChats();
  const hasUnread = unreadCount > 0;
  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount);
  const ariaLabel = hasUnread ? t("nav.chatsUnreadAria", { count: unreadCount }) : t("nav.chats");

  return (
    <Link
      href="/chats"
      aria-label={ariaLabel}
      data-chat-header-entry="true"
      className="press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-surface"
    >
      <ChatIcon className="h-[22px] w-[22px]" strokeWidth={1.9} />
      {hasUnread ? (
        <span
          data-unread-badge="chats-header"
          aria-hidden="true"
          className="absolute top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-bold text-primary-foreground"
        >
          {badgeText}
        </span>
      ) : null}
    </Link>
  );
}
