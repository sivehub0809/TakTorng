"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { PasswordField } from "@/components/ui/password-field";
import { TextField } from "@/components/ui/text-field";
import { signInAction } from "@/lib/auth/actions";
import type { SignInResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";
import { useHydrated } from "@/lib/use-hydrated";
import { requestWelcome } from "@/lib/welcome";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  validateSignIn,
  type FieldErrors,
  type SignInField,
} from "@/lib/validation";

interface LoginFormProps {
  /** e.g. errors.linkInvalid when an email link came back expired. */
  initialError?: MessageKey | null;
}

export function LoginForm({ initialError = null }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors<SignInField>>({});
  const [formError, setFormError] = useState<MessageKey | null>(initialError);
  const [isPending, startTransition] = useTransition();
  const hydrated = useHydrated();

  function handleEmailChange(value: string) {
    setEmail(value);
    setErrors((previous) => (previous.email ? { ...previous, email: undefined } : previous));
    setFormError(null);
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    setErrors((previous) => (previous.password ? { ...previous, password: undefined } : previous));
    setFormError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;

    const values = { email, password };
    const clientErrors = validateSignIn(values);
    setErrors(clientErrors);
    setFormError(null);
    if (Object.keys(clientErrors).length > 0) return;

    startTransition(async () => {
      let result: SignInResult;
      try {
        result = await signInAction(values);
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        // Queue the one-shot welcome for the feed that is about to load.
        requestWelcome();
        router.replace("/");
        router.refresh();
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
          id="login-email"
          name="email"
          type="email"
          label={t("login.emailLabel")}
          placeholder={t("login.emailPlaceholder")}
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

        <div className="flex flex-col gap-1.5">
          <PasswordField
            id="login-password"
            name="password"
            label={t("login.passwordLabel")}
            placeholder={t("login.passwordPlaceholder")}
            autoComplete="current-password"
            maxLength={PASSWORD_MAX_LENGTH}
            value={password}
            onChange={(event) => handlePasswordChange(event.target.value)}
            error={errors.password ? t(errors.password) : null}
            disabled={isPending}
          />
          <div className="flex justify-end">
            <Link
              href="/forgot-password"
              className="press inline-flex min-h-11 items-center rounded-full px-2 text-sm font-medium text-primary hover:underline"
            >
              {t("login.forgot")}
            </Link>
          </div>
        </div>

        {formError ? (
          <FormMessage tone="error">
            {t(formError)}
            {formError === "errors.emailNotConfirmed" ? (
              <>
                {" "}
                <Link
                  href={`/check-email?email=${encodeURIComponent(email.trim().toLowerCase())}`}
                  className="font-semibold underline underline-offset-2"
                >
                  {t("login.resendLink")}
                </Link>
              </>
            ) : null}
          </FormMessage>
        ) : null}

        <ActionButton
          type="submit"
          loading={isPending}
          loadingText={t("login.submitting")}
          className="mt-1"
          disabled={!hydrated}
        >
          {t("login.submit")}
        </ActionButton>
      </form>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-1 text-sm text-muted">
        <span>{t("login.noAccount")}</span>
        <Link
          href="/signup"
          className="press inline-flex min-h-11 items-center px-1 font-semibold text-primary hover:underline"
        >
          {t("login.createAccount")}
        </Link>
      </div>
    </div>
  );
}
