"use client";

import { useEffect, useState, useTransition } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { resendVerificationAction } from "@/lib/auth/actions";
import type { EmailActionResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";

const COOLDOWN_SECONDS = 60;

interface ResendVerificationProps {
  email: string;
}

/**
 * Resend button with a 60 second countdown. The countdown is timestamp-based
 * so it stays accurate even if the tab is backgrounded.
 */
export function ResendVerification({ email }: ResendVerificationProps) {
  const [resumeAt, setResumeAt] = useState(() => Date.now() + COOLDOWN_SECONDS * 1000);
  const [secondsLeft, setSecondsLeft] = useState(COOLDOWN_SECONDS);
  const [status, setStatus] = useState<"idle" | "sent" | "error">("idle");
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let timer: number | undefined;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((resumeAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0 && timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };

    tick();
    timer = window.setInterval(tick, 500);

    return () => {
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [resumeAt]);

  const coolingDown = secondsLeft > 0;
  const canResend = !coolingDown && !isPending && email.length > 0;

  function handleResend() {
    if (!canResend) return;

    setStatus("idle");
    setErrorKey(null);

    startTransition(async () => {
      let result: EmailActionResult;
      try {
        result = await resendVerificationAction({ email });
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        setStatus("sent");
        setResumeAt(Date.now() + COOLDOWN_SECONDS * 1000);
        setSecondsLeft(COOLDOWN_SECONDS);
        return;
      }

      setStatus("error");
      setErrorKey(result.fieldErrors?.email ?? result.formError ?? "errors.generic");
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <ActionButton
        type="button"
        variant={coolingDown ? "secondary" : "primary"}
        loading={isPending}
        loadingText={t("checkEmail.resending")}
        disabled={coolingDown || email.length === 0}
        onClick={handleResend}
      >
        {coolingDown ? t("checkEmail.countdown", { seconds: secondsLeft }) : t("checkEmail.resend")}
      </ActionButton>

      {status === "sent" ? (
        <FormMessage tone="success">{t("checkEmail.resent")}</FormMessage>
      ) : null}

      {status === "error" && errorKey ? (
        <FormMessage tone="error">{t(errorKey)}</FormMessage>
      ) : null}
    </div>
  );
}
