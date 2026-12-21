import type { MessageKey } from "@/lib/i18n";

/**
 * Shared validation rules. The exact same functions run in the browser forms
 * (for instant feedback) and inside every server action (as the source of truth).
 */

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const DISPLAY_NAME_MAX_LENGTH = 50;
export const EMAIL_MAX_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type FieldErrors<Field extends string> = Partial<Record<Field, MessageKey>>;

export type SignInField = "email" | "password";
export type SignUpField = "displayName" | "username" | "email" | "password" | "confirmPassword";
export type ResetPasswordField = "password" | "confirmPassword";
export type EmailField = "email";

export interface SignInInput {
  email: string;
  password: string;
}

export interface SignUpInput {
  displayName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export interface ResetPasswordInput {
  password: string;
  confirmPassword: string;
}

export interface EmailInput {
  email: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Reads a value as a string; anything that isn't a string becomes "". */
function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function hasErrors(errors: FieldErrors<string>): boolean {
  return Object.keys(errors).length > 0;
}

export function normalizeEmail(value: unknown): string {
  return asString(value).trim().toLowerCase();
}

export function normalizeUsername(value: unknown): string {
  return asString(value).trim().toLowerCase();
}

/**
 * Keeps the username field tidy while typing: lowercase, no spaces, only
 * letters / numbers / underscores, at most 20 characters.
 */
export function sanitizeUsernameInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 20);
}

export function normalizeDisplayName(value: unknown): string {
  return asString(value).trim().replace(/\s+/g, " ");
}

export function validateEmail(value: unknown): MessageKey | undefined {
  const email = normalizeEmail(value);
  if (!email) return "errors.emailRequired";
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) return "errors.emailInvalid";
  return undefined;
}

export function validatePassword(value: unknown): MessageKey | undefined {
  const password = asString(value);
  if (!password) return "errors.passwordRequired";
  if (password.length < PASSWORD_MIN_LENGTH) return "errors.passwordTooShort";
  if (password.length > PASSWORD_MAX_LENGTH) return "errors.passwordTooLong";
  return undefined;
}

export function validateConfirmPassword(password: unknown, confirmPassword: unknown): MessageKey | undefined {
  const confirm = asString(confirmPassword);
  if (!confirm) return "errors.confirmRequired";
  if (asString(password) !== confirm) return "errors.passwordMismatch";
  return undefined;
}

export function validateUsername(value: unknown): MessageKey | undefined {
  const username = normalizeUsername(value);
  if (!username) return "errors.usernameRequired";
  if (username.length < 3 || username.length > 20) return "errors.usernameLength";
  if (!USERNAME_PATTERN.test(username)) return "errors.usernameFormat";
  return undefined;
}

export function validateDisplayName(value: unknown): MessageKey | undefined {
  const displayName = normalizeDisplayName(value);
  if (!displayName) return "errors.nameRequired";
  if (displayName.length > DISPLAY_NAME_MAX_LENGTH) return "errors.nameTooLong";
  return undefined;
}

export function validateSignIn(input: unknown): FieldErrors<SignInField> {
  const values: Record<string, unknown> = isRecord(input) ? input : {};
  const errors: FieldErrors<SignInField> = {};

  const email = validateEmail(values.email);
  if (email) errors.email = email;

  // Never enforce the new-password minimum here: existing accounts may predate
  // it, and sign-in should simply ask Supabase whether the password is right.
  const password = asString(values.password);
  if (!password) errors.password = "errors.passwordRequired";
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = "errors.passwordTooLong";

  return errors;
}

export function validateSignUp(input: unknown): FieldErrors<SignUpField> {
  const values: Record<string, unknown> = isRecord(input) ? input : {};
  const errors: FieldErrors<SignUpField> = {};

  const displayName = validateDisplayName(values.displayName);
  if (displayName) errors.displayName = displayName;

  const username = validateUsername(values.username);
  if (username) errors.username = username;

  const email = validateEmail(values.email);
  if (email) errors.email = email;

  const password = validatePassword(values.password);
  if (password) errors.password = password;

  const confirmPassword = validateConfirmPassword(values.password, values.confirmPassword);
  if (confirmPassword) errors.confirmPassword = confirmPassword;

  return errors;
}

export function validateResetPassword(input: unknown): FieldErrors<ResetPasswordField> {
  const values: Record<string, unknown> = isRecord(input) ? input : {};
  const errors: FieldErrors<ResetPasswordField> = {};

  const password = validatePassword(values.password);
  if (password) errors.password = password;

  const confirmPassword = validateConfirmPassword(values.password, values.confirmPassword);
  if (confirmPassword) errors.confirmPassword = confirmPassword;

  return errors;
}

export function validateEmailInput(input: unknown): FieldErrors<EmailField> {
  const values: Record<string, unknown> = isRecord(input) ? input : {};
  const errors: FieldErrors<EmailField> = {};

  const email = validateEmail(values.email);
  if (email) errors.email = email;

  return errors;
}
