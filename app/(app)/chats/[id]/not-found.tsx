import Link from "next/link";

import { PushedScreen } from "@/components/app/pushed-screen";
import { ChatIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

/** Shown when /chats/[id] is not a conversation the signed-in user belongs to. */
export default function ChatThreadNotFound() {
  return (
    <PushedScreen title={t("meta.chat")} fallbackHref="/chats">
      <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-surface text-muted">
          <ChatIcon className="h-9 w-9" />
        </div>
        <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
          {t("chat.notFoundTitle")}
        </h1>
        <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
          {t("chat.notFoundBody")}
        </p>
        <Link
          href="/chats"
          className="press mt-6 inline-flex h-12 items-center justify-center rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          {t("chat.backToChats")}
        </Link>
      </section>
    </PushedScreen>
  );
}
