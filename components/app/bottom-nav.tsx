"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { HomeIcon, SearchIcon, UserIcon, UsersIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { t, type MessageKey } from "@/lib/i18n";

interface NavItem {
  href: string;
  label: MessageKey;
  Icon: typeof HomeIcon;
}

const ITEMS: NavItem[] = [
  { href: "/", label: "nav.feed", Icon: HomeIcon },
  { href: "/search", label: "nav.search", Icon: SearchIcon },
  { href: "/people", label: "nav.people", Icon: UsersIcon },
  { href: "/profile", label: "nav.profile", Icon: UserIcon },
];

/** Fixed, frosted bottom tab bar scoped to the max-w-md app frame. */
export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label={t("nav.label")}
      className="fixed bottom-0 left-1/2 z-30 w-full max-w-md -translate-x-1/2 border-t border-border/60 bg-background/85 backdrop-blur-xl"
    >
      <div className="grid grid-cols-4 pb-[env(safe-area-inset-bottom)]">
        {ITEMS.map(({ href, label, Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "press flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
                active ? "text-primary" : "text-muted",
              )}
            >
              <Icon className="h-6 w-6" strokeWidth={active ? 2.1 : 1.8} />
              <span>{t(label)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
