"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { signOutAction } from "@/lib/auth/actions";
import type { SignOutResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";

export function LogoutButton() {
  const router = useRouter();
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleLogout() {
    if (isPending) return;
    setFormError(null);

    startTransition(async () => {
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
