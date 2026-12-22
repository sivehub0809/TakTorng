import Link from "next/link";

import { Avatar } from "@/components/app/avatar";
import { Logo } from "@/components/logo";
import type { FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

/** Frosted sticky feed header: my avatar opens the profile tab, logo is centered. */
export function FeedHeader({ me }: { me: FeedUser }) {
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
    </header>
  );
}
