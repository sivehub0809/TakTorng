import Link from "next/link";

import { Logo } from "@/components/logo";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

interface AuthHeaderProps {
  /** When set, a 44×44px back arrow linking here is shown on the left. */
  backHref?: string;
}

/** Compact brand header used on the auth screens other than /login. */
export function AuthHeader({ backHref }: AuthHeaderProps) {
  return (
    <header className="relative flex h-11 items-center justify-center">
      {backHref ? (
        <Link
          href={backHref}
          aria-label={t("a11y.back")}
          className="press absolute left-0 flex h-11 w-11 items-center justify-center rounded-full text-foreground hover:bg-surface"
        >
          <ArrowLeftIcon className="h-5 w-5" />
        </Link>
      ) : null}
      <div className="flex items-center gap-2">
        <Logo size={32} />
        <span className="text-base font-semibold tracking-tight text-foreground">
          {t("app.name")}
        </span>
      </div>
    </header>
  );
}
