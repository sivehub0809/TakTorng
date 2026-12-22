"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type FormEvent } from "react";

import { PasswordStrength } from "@/components/auth/password-strength";
import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { PasswordField } from "@/components/ui/password-field";
import { TextField, type HintTone } from "@/components/ui/text-field";
import { checkUsernameAction, signUpAction } from "@/lib/auth/actions";
import type { SignUpResult } from "@/lib/auth/types";
import { t, type MessageKey } from "@/lib/i18n";
import { useHydrated } from "@/lib/use-hydrated";
import { requestWelcome } from "@/lib/welcome";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  sanitizeUsernameInput,
  validateSignUp,
  type FieldErrors,
  type SignUpField,
} from "@/lib/validation";

const USERNAME_DEBOUNCE_MS = 450;

type UsernameStatus =
  | { state: "idle" }
  | { state: "short" }
  | { state: "checking" }
  | { state: "available" }
  | { state: "taken" }
  | { state: "error"; messageKey: MessageKey };

interface SignupValues {
  displayName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export function SignupForm() {
  const router = useRouter();
  const [values, setValues] = useState<SignupValues>({
    displayName: "",
    username: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [errors, setErrors] = useState<FieldErrors<SignUpField>>({});
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>({ state: "idle" });
  const [isPending, startTransition] = useTransition();
  const hydrated = useHydrated();

  const username = values.username;

  // Live, debounced username availability check against public.profiles
  // (through the checkUsernameAction server action).
  useEffect(() => {
    if (username.length === 0) {
      setUsernameStatus({ state: "idle" });
      return;
    }
    if (username.length < 3) {
      setUsernameStatus({ state: "short" });
      return;
    }

    setUsernameStatus({ state: "checking" });
    let cancelled = false;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await checkUsernameAction({ username });
          if (cancelled) return;
          if (!result.ok) {
            setUsernameStatus({ state: "error", messageKey: result.error });
            return;
          }
          setUsernameStatus(result.available ? { state: "available" } : { state: "taken" });
        } catch {
          if (!cancelled) {
            setUsernameStatus({ state: "error", messageKey: "errors.usernameCheckFailed" });
          }
        }
      })();
    }, USERNAME_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [username]);

  function updateField(field: SignUpField, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous));
    setFormError(null);
  }

  function handleUsernameChange(rawValue: string) {
    const next = sanitizeUsernameInput(rawValue);
    if (next !== values.username) {
      // Drop any stale availability result immediately; the debounced check
      // below will confirm the new value.
      setUsernameStatus(
        next.length === 0
          ? { state: "idle" }
          : next.length < 3
            ? { state: "short" }
            : { state: "checking" },
      );
    }
    updateField("username", next);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;

    const clientErrors = validateSignUp(values);
    // Block usernames the live check already knows are unusable. If a check is
    // still in flight (or never ran) the server action re-checks before signUp.
    if (!clientErrors.username) {
      if (usernameStatus.state === "short") {
        clientErrors.username = "errors.usernameLength";
      } else if (usernameStatus.state === "taken") {
        clientErrors.username = "errors.usernameTaken";
      } else if (usernameStatus.state === "error") {
        clientErrors.username = usernameStatus.messageKey;
      }
    }

    setErrors(clientErrors);
    setFormError(null);
    if (Object.keys(clientErrors).length > 0) return;

    startTransition(async () => {
      let result: SignUpResult;
      try {
        result = await signUpAction(values);
      } catch {
        result = { ok: false, formError: "errors.generic" };
      }

      if (result.ok) {
        if (result.needsEmailConfirmation) {
          router.push(`/check-email?email=${encodeURIComponent(values.email.trim().toLowerCase())}`);
        } else {
          // The confirmation link path sets its own welcome marker on "/".
          requestWelcome();
          router.replace("/");
          router.refresh();
        }
        return;
      }

      if (result.fieldErrors) {
        setErrors(result.fieldErrors);
        if (result.fieldErrors.username === "errors.usernameTaken") {
          setUsernameStatus({ state: "taken" });
        }
      }
      setFormError(result.formError ?? null);
    });
  }

  const liveUsernameError: MessageKey | null =
    usernameStatus.state === "short"
      ? "errors.usernameLength"
      : usernameStatus.state === "taken"
        ? "errors.usernameTaken"
        : usernameStatus.state === "error"
          ? usernameStatus.messageKey
          : null;

  const usernameErrorKey = errors.username ?? liveUsernameError;

  const usernameHintKey: MessageKey | null =
    usernameStatus.state === "checking"
      ? "signup.usernameChecking"
      : usernameStatus.state === "available"
        ? "signup.usernameAvailable"
        : null;

  const usernameHintTone: HintTone =
    usernameHintKey === "signup.usernameAvailable" ? "success" : "muted";

  return (
    <div className="flex flex-col">
      <form onSubmit={handleSubmit} method="post" noValidate className="flex flex-col gap-4">
        <TextField
          id="signup-name"
          name="name"
          label={t("signup.nameLabel")}
          placeholder={t("signup.namePlaceholder")}
          autoComplete="name"
          maxLength={50}
          value={values.displayName}
          onChange={(event) => updateField("displayName", event.target.value)}
          error={errors.displayName ? t(errors.displayName) : null}
          disabled={isPending}
        />

        <TextField
          id="signup-username"
          name="username"
          label={t("signup.usernameLabel")}
          placeholder={t("signup.usernamePlaceholder")}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          maxLength={20}
          value={values.username}
          onChange={(event) => handleUsernameChange(event.target.value)}
          error={usernameErrorKey ? t(usernameErrorKey) : null}
          hint={usernameHintKey ? t(usernameHintKey) : t("signup.usernameHint")}
          hintTone={usernameHintTone}
          disabled={isPending}
        />

        <TextField
          id="signup-email"
          name="email"
          type="email"
          label={t("signup.emailLabel")}
          placeholder={t("signup.emailPlaceholder")}
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={EMAIL_MAX_LENGTH}
          value={values.email}
          onChange={(event) => updateField("email", event.target.value)}
          error={errors.email ? t(errors.email) : null}
          disabled={isPending}
        />

        <div className="flex flex-col gap-2">
          <PasswordField
            id="signup-password"
            name="password"
            label={t("signup.passwordLabel")}
            placeholder={t("signup.passwordPlaceholder")}
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
            value={values.password}
            onChange={(event) => updateField("password", event.target.value)}
            error={errors.password ? t(errors.password) : null}
            disabled={isPending}
          />
          {values.password && !errors.password ? (
            <PasswordStrength password={values.password} />
          ) : null}
        </div>

        <PasswordField
          id="signup-confirm"
          name="confirmPassword"
          label={t("signup.confirmLabel")}
          placeholder={t("signup.confirmPlaceholder")}
          autoComplete="new-password"
          maxLength={PASSWORD_MAX_LENGTH}
          value={values.confirmPassword}
          onChange={(event) => updateField("confirmPassword", event.target.value)}
          error={errors.confirmPassword ? t(errors.confirmPassword) : null}
          disabled={isPending}
        />

        {formError ? <FormMessage tone="error">{t(formError)}</FormMessage> : null}

        <ActionButton
          type="submit"
          loading={isPending}
          loadingText={t("signup.submitting")}
          className="mt-1"
          disabled={!hydrated}
        >
          {t("signup.submit")}
        </ActionButton>

        <p className="px-2 text-center text-sm leading-relaxed text-muted">
          {t("signup.legalPrefix")}{" "}
          <Link
            href="/terms"
            className="press inline-block py-1 font-medium text-primary underline-offset-2 hover:underline"
          >
            {t("signup.terms")}
          </Link>{" "}
          {t("signup.legalAnd")}{" "}
          <Link
            href="/privacy"
            className="press inline-block py-1 font-medium text-primary underline-offset-2 hover:underline"
          >
            {t("signup.privacy")}
          </Link>
        </p>
      </form>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-1 text-sm text-muted">
        <span>{t("signup.haveAccount")}</span>
        <Link
          href="/login"
          className="press inline-flex min-h-11 items-center px-1 font-semibold text-primary hover:underline"
        >
          {t("signup.login")}
        </Link>
      </div>
    </div>
  );
}
