"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { TextField } from "@/components/ui/text-field";
import { requestPasswordResetAction } from "@/lib/auth/actions";
import type { EmailActionResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";
import { useHydrated } from "@/lib/use-hydrated";
import {
  EMAIL_MAX_LENGTH,
  validateEmailInput,
  type EmailField,
  type FieldErrors,
} from "@/lib/validation";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<FieldErrors<EmailField>>({});
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const hydrated = useHydrated();

  function handleEmailChange(value: string) {
    setEmail(value);
    setErrors((previous) => (previous.email ? { ...previous, email: undefined } : previous));
    setFormError(null);
    setSentTo(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;

    const values = { email };
    const clientErrors = validateEmailInput(values);
    setErrors(clientErrors);
    setFormError(null);
    setSentTo(null);
    if (Object.keys(clientErrors).length > 0) return;

    const normalizedEmail = email.trim().toLowerCase();

    startTransition(async () => {
      let result: EmailActionResult;
      try {
        result = await requestPasswordResetAction(values);
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        setSentTo(normalizedEmail);
        return;
      }

      setErrors(result.fieldErrors ?? {});
      setFormError(result.formError ?? null);
    });
  }

  return (
    <div className="flex flex-col">
      <form onSubmit={handleSubmit} method="post" noValidate className="flex flex-col gap-4">
        <TextField
          id="forgot-email"
          name="email"
          type="email"
          label={t("forgot.emailLabel")}
          placeholder={t("forgot.emailPlaceholder")}
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={EMAIL_MAX_LENGTH}
          value={email}
          onChange={(event) => handleEmailChange(event.target.value)}
          error={errors.email ? t(errors.email) : null}
          disabled={isPending}
        />

        {sentTo ? (
          <FormMessage tone="success">{t("forgot.success", { email: sentTo })}</FormMessage>
        ) : null}

        {formError ? <FormMessage tone="error">{t(formError)}</FormMessage> : null}

        <ActionButton
          type="submit"
          loading={isPending}
          loadingText={t("forgot.submitting")}
          className="mt-1"
          disabled={!hydrated}
        >
          {t("forgot.submit")}
        </ActionButton>
      </form>

      <div className="mt-6 flex items-center justify-center">
        <Link
          href="/login"
          className="press inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary hover:underline"
        >
          {t("forgot.backToLogin")}
        </Link>
      </div>
    </div>
  );
}
