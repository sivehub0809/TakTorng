"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { ArrowLeftIcon } from "@/components/ui/icons";
import { canGoBackInApp } from "@/lib/history-depth";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

const EXIT_MS = 200;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface PushedScreenProps {
  title: string;
  /** Where the back button goes when there is no in-app history. */
  fallbackHref?: string;
  /** Bound the screen to the viewport (internal scrolling, e.g. a chat thread). */
  fullHeight?: boolean;
  /** Replace the default centered-title header (receives the animated back handler). */
  header?: (controls: { goBack: () => void }) => ReactNode;
  children: ReactNode;
}

/**
 * Pushed route screen: slides in from the right on mount and slides back out
 * before navigating when the header back button is pressed (transform only,
 * <= 220ms; instant under reduced motion).
 */
export function PushedScreen({
  title,
  fallbackHref = "/people",
  fullHeight = false,
  header,
  children,
}: PushedScreenProps) {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  const goBack = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;

    const navigate = () => {
      // A cold deep link has no in-app page behind it: replace with the
      // parent tab instead of leaving the app (or hitting a blank tab).
      if (canGoBackInApp()) router.back();
      else router.replace(fallbackHref);
    };

    if (prefersReducedMotion()) {
      navigate();
      return;
    }

    setClosing(true);
    window.setTimeout(navigate, EXIT_MS);
  }, [fallbackHref, router]);

  return (
    <div
      data-state={closing ? "closing" : "open"}
      className={cn(
        "screen-slide flex flex-col bg-background",
        // A fixed-height pushed screen must not be a flex-grow item: flex-basis
        // 0 would override h-dvh in a min-h-dvh parent, letting the document
        // grow and breaking the internal scroll region. `overflow-clip` (not
        // hidden) keeps this shell from becoming a scroll container when a
        // focused composer/attachment changes height: focus and Playwright's
        // scrollIntoView must never shift the header and composer offscreen.
        fullHeight ? "h-dvh shrink-0 overflow-clip" : "min-h-dvh flex-1",
      )}
    >
      {header ? (
        header({ goBack })
      ) : (
        <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur-xl">
          <div className="relative flex h-14 items-center justify-center px-14">
            <button
              type="button"
              onClick={goBack}
              aria-label={t("a11y.back")}
              className="press absolute top-1/2 left-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-foreground hover:bg-surface"
            >
              <ArrowLeftIcon className="h-5 w-5" />
            </button>
            <h1 className="truncate text-lg font-bold tracking-tight text-foreground">{title}</h1>
          </div>
        </header>
      )}

      {children}
    </div>
  );
}
