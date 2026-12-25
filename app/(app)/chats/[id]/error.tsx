"use client";

import Link from "next/link";

import { PushedScreen } from "@/components/app/pushed-screen";
import { ActionButton } from "@/components/ui/action-button";
import { ChatIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

/** Error boundary for /chats/[id] when the conversation could not be loaded. */
export default function ChatThreadError({ reset }: { reset: () => void }) {
  return (
    <PushedScreen title={t("meta.chat")} fallbackHref="/chats">
      <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
          <ChatIcon className="h-9 w-9" />
        </div>
        <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
          {t("chat.loadErrorTitle")}
        </h1>
        <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
          {t("chat.loadErrorBody")}
        </p>
        <div className="mt-6 w-full max-w-xs">
          <ActionButton onClick={reset}>{t("feed.retry")}</ActionButton>
        </div>
        <Link
          href="/chats"
          className="press mt-2 inline-flex h-11 items-center justify-center rounded-full px-4 text-sm font-medium text-primary hover:bg-surface"
        >
          {t("chat.backToChats")}
        </Link>
      </section>
    </PushedScreen>
  );
}
