"use client";

import { useEffect, useState } from "react";

import { BrandStage } from "@/components/brand-stage";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { hasPendingWelcome, isWelcomeActive, welcomeRequestedByUrl } from "@/lib/welcome";

const SESSION_KEY = "taktorng:splash-shown";
const MAX_VISIBLE_MS = 1000;
const FADE_MS = 200;

type Phase = "hidden" | "visible" | "leaving";

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function markSplashShown() {
  try {
    window.sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    // Private mode or storage disabled — the splash just shows again later.
  }
}

/**
 * First-load splash overlay. It is visible only while the real session check
 * (supabase.auth.getUser) is in flight and never longer than 1 second.
 * Once it has finished in a tab it is skipped for the rest of that tab session.
 *
 * It shares the blue brand stage with the welcome screen. When a welcome is
 * queued (login/signup) or already on screen (email confirmation), the splash
 * stays hidden so the blue background and logo hand over with no flash.
 */
export function Splash() {
  const [phase, setPhase] = useState<Phase>("hidden");

  useEffect(() => {
    let alreadyShown = false;
    try {
      alreadyShown = window.sessionStorage.getItem(SESSION_KEY) === "1";
    } catch {
      alreadyShown = false;
    }
    if (alreadyShown) return;

    // The welcome is the first screen after login/signup/confirmation; never
    // paint the splash underneath or over it.
    if (welcomeRequestedByUrl() || isWelcomeActive() || hasPendingWelcome()) {
      markSplashShown();
      return;
    }

    setPhase("visible");

    let finished = false;
    let maxTimer: number | undefined;
    let fadeTimer: number | undefined;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (maxTimer !== undefined) window.clearTimeout(maxTimer);
      markSplashShown();

      if (prefersReducedMotion()) {
        // Reduced motion: static logo, no fade — just remove the overlay.
        setPhase("hidden");
        return;
      }

      setPhase("leaving");
      fadeTimer = window.setTimeout(() => setPhase("hidden"), FADE_MS + 40);
    };

    // Hard cap: the splash can never stay longer than 1 second.
    maxTimer = window.setTimeout(finish, MAX_VISIBLE_MS);

    // Ask the Auth server to validate the current session for real.
    void (async () => {
      try {
        const supabase = createClient();
        await supabase.auth.getUser();
      } catch {
        // Offline or misconfigured — the splash still ends.
      } finally {
        finish();
      }
    })();

    return () => {
      finished = true;
      if (maxTimer !== undefined) window.clearTimeout(maxTimer);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, []);

  if (phase === "hidden") return null;

  const leaving = phase === "leaving";

  return (
    <div
      aria-hidden={leaving ? true : undefined}
      className={`splash-fade fixed inset-0 z-50 flex flex-col items-center justify-center bg-primary px-6 text-primary-foreground ${
        leaving ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <BrandStage textClassName="text-2xl font-semibold tracking-tight">{t("app.name")}</BrandStage>
      <p role="status" className="sr-only">
        {t("splash.loading")}
      </p>
    </div>
  );
}
