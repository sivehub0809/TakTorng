import Link from "next/link";
import type { ReactNode } from "react";

import { ArrowLeftIcon } from "@/components/ui/icons";
import { t, type MessageKey } from "@/lib/i18n";

interface ComingSoonProps {
  title: MessageKey;
  heading: MessageKey;
  body: MessageKey;
  icon: ReactNode;
}

/**
 * Simple "coming next" tab screen with a frosted centered header and a working
 * back-to-feed action. Replaced by the real screens in phase B2.
 */
export function ComingSoon({ title, heading, body, icon }: ComingSoonProps) {
  return (
    <main className="flex flex-1 flex-col pb-[calc(5rem_+_env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur-xl">
        <div className="flex h-14 items-center justify-center px-4">
          <h1 className="truncate text-lg font-bold tracking-tight text-foreground">{t(title)}</h1>
        </div>
      </header>

      <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
          {icon}
        </div>
        <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">{t(heading)}</h2>
        <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">{t(body)}</p>
        <Link
          href="/"
          className="press mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground select-none hover:bg-primary-hover"
        >
          <ArrowLeftIcon className="h-5 w-5" />
          {t("comingSoon.backToFeed")}
        </Link>
      </section>
    </main>
  );
}
