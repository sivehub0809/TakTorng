"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import { BrandStage } from "@/components/brand-stage";
import { t } from "@/lib/i18n";
import {
  clearWelcomeUrl,
  consumePendingWelcome,
  setWelcomeActive,
} from "@/lib/welcome";

const ENTRY_MS = 400;
const HOLD_MS = 1200;
const FADE_MS = 300;
const REDUCED_HOLD_MS = 1200;

// useLayoutEffect shows the overlay before the browser paints a client
// navigation (no flash of the feed); useEffect on the server avoids React's
// layout-effect SSR warning.
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface WelcomeProps {
  /** Profile display name; an empty value renders just "welcome". */
  name: string;
  /** True for the email-confirmation redirect, which renders on the server. */
  initialFromCallback?: boolean;
}

/**
 * Full-screen #3390ec welcome shown once after a login or signup.
 *
 * Timeline: logo springs in over 400ms, the greeting fades up over 300ms
 * (starting at 100ms), then a 1.2s hold and a 300ms fade into the already
 * loaded feed — about 1.9s total. Tapping anywhere, Enter/Space or Escape
 * skips it immediately. With prefers-reduced-motion the logo and text are
 * static and the overlay simply disappears after the hold.
 */
export function Welcome({ name, initialFromCallback = false }: WelcomeProps) {
  const [visible, setVisible] = useState(initialFromCallback);
  const [leaving, setLeaving] = useState(false);

  // Consume the one-shot trigger before paint. The email-confirmation URL is
  // cleared immediately so a refresh of this tab never replays it.
  useIsomorphicLayoutEffect(() => {
    const pending = consumePendingWelcome();
    if (initialFromCallback) clearWelcomeUrl();
    if (initialFromCallback || pending) {
      setWelcomeActive(true);
      setVisible(true);
    }
  }, [initialFromCallback]);

  // Keep the splash hidden while the overlay is on screen.
  useEffect(() => {
    if (!visible) return;
    setWelcomeActive(true);
    return () => setWelcomeActive(false);
  }, [visible]);

  // Lock the page behind the overlay so a stray swipe cannot scroll the feed.
  useEffect(() => {
    if (!visible) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [visible]);

  // Hold, then fade out (or disappear instantly with reduced motion).
  useEffect(() => {
    if (!visible) return;
    const reduced = prefersReducedMotion();
    const timer = window.setTimeout(
      () => {
        if (reduced) setVisible(false);
        else setLeaving(true);
      },
      reduced ? REDUCED_HOLD_MS : ENTRY_MS + HOLD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [visible]);

  // Remove the overlay once the short fade has finished.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setVisible(false), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const dismiss = useCallback(() => {
    setLeaving(false);
    setVisible(false);
  }, []);

  // Escape skips as well as a tap / Enter / Space.
  useEffect(() => {
    if (!visible || leaving) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismiss();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dismiss, leaving, visible]);

  if (!visible) return null;

  const greeting = name ? t("welcome.greetingWithName", { name }) : t("welcome.greeting");

  return (
    <button
      type="button"
      onClick={dismiss}
      data-state={leaving ? "leaving" : "active"}
      className="welcome-screen fixed inset-0 z-50 flex h-dvh w-full cursor-pointer appearance-none flex-col items-center justify-center overflow-hidden border-0 bg-primary px-6 text-primary-foreground outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary-foreground"
    >
      <BrandStage
        logoClassName="welcome-logo"
        textClassName="welcome-text text-3xl leading-tight font-semibold tracking-tight"
      >
        {greeting}
      </BrandStage>
      <span className="sr-only">{t("welcome.tapToSkip")}</span>
    </button>
  );
}
