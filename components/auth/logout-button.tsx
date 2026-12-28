"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { signOutAction } from "@/lib/auth/actions";
import type { SignOutResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";
import { releasePushSubscription } from "@/lib/push/client";

export function LogoutButton() {
  const router = useRouter();
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleLogout() {
    if (isPending) return;
    setFormError(null);

    startTransition(async () => {
      // Best-effort: stop push notifications for this account on this device
      // before clearing the session cookies, without blocking logout for long.
      try {
        await Promise.race([
          releasePushSubscription().catch(() => false),
          new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 1500)),
        ]);
      } catch {
        // Logout still proceeds even if push cleanup fails.
      }

      let result: SignOutResult;
      try {
        result = await signOutAction();
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        router.replace("/login");
        router.refresh();
        return;
      }

      setFormError(result.formError ?? "errors.generic");
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <ActionButton
        type="button"
        variant="secondary"
        loading={isPending}
        loadingText={t("home.loggingOut")}
        onClick={handleLogout}
      >
        {t("home.logout")}
      </ActionButton>

      {formError ? <FormMessage tone="error">{t(formError)}</FormMessage> : null}
    </div>
  );
}
