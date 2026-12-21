"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type FormEvent } from "react";

import { PasswordStrength } from "@/components/auth/password-strength";
import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { CheckIcon } from "@/components/ui/icons";
import { PasswordField } from "@/components/ui/password-field";
import { updatePasswordAction } from "@/lib/auth/actions";
import type { UpdatePasswordResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";
import { useHydrated } from "@/lib/use-hydrated";
import {
  PASSWORD_MAX_LENGTH,
  validateResetPassword,
  type FieldErrors,
  type ResetPasswordField,
} from "@/lib/validation";

const REDIRECT_DELAY_MS = 1200;

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors<ResetPasswordField>>({});
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [succeeded, setSucceeded] = useState(false);
  const [isPending, startTransition] = useTransition();
  const hydrated = useHydrated();

  // After a successful update the recovery session is a normal session, so the
  // user can go straight to their home page.
  useEffect(() => {
    if (!succeeded) return;
    const timer = window.setTimeout(() => {
      router.replace("/");
      router.refresh();
    }, REDIRECT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [succeeded, router]);

  function updateField(field: ResetPasswordField, value: string) {
    if (field === "password") setPassword(value);
    else setConfirmPassword(value);
    setErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous));
    setFormError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending || succeeded) return;

    const values = { password, confirmPassword };
    const clientErrors = validateResetPassword(values);
    setErrors(clientErrors);
    setFormError(null);
    if (Object.keys(clientErrors).length > 0) return;

    startTransition(async () => {
      let result: UpdatePasswordResult;
      try {
        result = await updatePasswordAction(values);
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        setSucceeded(true);
        return;
      }

      setErrors(result.fieldErrors ?? {});
      setFormError(result.formError ?? null);
    });
  }

  if (succeeded) {
    return (
      <div
        role="status"
        className="flex flex-col items-center gap-3 rounded-3xl border border-success/30 bg-success/10 px-5 py-7 text-center"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-background text-success">
          <CheckIcon className="h-6 w-6" />
        </span>
        <p className="text-sm leading-relaxed text-success">{t("reset.success")}</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} method="post" noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <PasswordField
          id="reset-password"
          name="password"
          label={t("reset.passwordLabel")}
          placeholder={t("reset.passwordPlaceholder")}
          autoComplete="new-password"
          maxLength={PASSWORD_MAX_LENGTH}
          value={password}
          onChange={(event) => updateField("password", event.target.value)}
          error={errors.password ? t(errors.password) : null}
          disabled={isPending}
        />
        {password && !errors.password ? <PasswordStrength password={password} /> : null}
      </div>

      <PasswordField
        id="reset-confirm"
        name="confirmPassword"
        label={t("reset.confirmLabel")}
        placeholder={t("reset.confirmPlaceholder")}
        autoComplete="new-password"
        maxLength={PASSWORD_MAX_LENGTH}
        value={confirmPassword}
        onChange={(event) => updateField("confirmPassword", event.target.value)}
        error={errors.confirmPassword ? t(errors.confirmPassword) : null}
        disabled={isPending}
      />

      {formError ? (
        <FormMessage tone="error">
          {t(formError)}
          {formError === "errors.sessionExpired" ? (
            <>
              {" "}
              <Link
                href="/forgot-password"
                className="font-semibold underline underline-offset-2"
              >
                {t("reset.requestNew")}
              </Link>
            </>
          ) : null}
        </FormMessage>
      ) : null}

      <ActionButton
        type="submit"
        loading={isPending}
        loadingText={t("reset.submitting")}
        className="mt-1"
        disabled={!hydrated}
      >
        {t("reset.submit")}
      </ActionButton>
    </form>
  );
}
