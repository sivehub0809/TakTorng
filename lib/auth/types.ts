import type { MessageKey } from "@/lib/i18n";
import type {
  EmailField,
  FieldErrors,
  ResetPasswordField,
  SignInField,
  SignUpField,
} from "@/lib/validation";

export type SignUpResult =
  | { ok: true; needsEmailConfirmation: boolean }
  | { ok: false; fieldErrors?: FieldErrors<SignUpField>; formError?: MessageKey };

export type SignInResult =
  | { ok: true }
  | { ok: false; fieldErrors?: FieldErrors<SignInField>; formError?: MessageKey };

export type EmailActionResult =
  | { ok: true }
  | { ok: false; fieldErrors?: FieldErrors<EmailField>; formError?: MessageKey };

export type UpdatePasswordResult =
  | { ok: true }
  | { ok: false; fieldErrors?: FieldErrors<ResetPasswordField>; formError?: MessageKey };

export type SignOutResult = { ok: true } | { ok: false; formError?: MessageKey };

export type UsernameCheckResult =
  | { ok: true; available: boolean }
  | { ok: false; error: MessageKey };
