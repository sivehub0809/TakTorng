import type { MessageKey } from "@/lib/i18n";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation";

export type PasswordScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  /** 0 = too short, 1 = weak, 2 = fair, 3 = good, 4 = strong */
  score: PasswordScore;
  labelKey: MessageKey;
}

/**
 * Lightweight, offline strength estimate. The only hard rule is the 8
 * character minimum; the rest is guidance shown live under the field.
 */
export function getPasswordStrength(password: string): PasswordStrength {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { score: 0, labelKey: "strength.tooShort" };
  }

  let points = 0;
  if (password.length >= 12) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password)) points += 1;
  if (/[^A-Za-z0-9]/.test(password)) points += 1;

  const score = Math.min(4, 1 + points) as PasswordScore;

  switch (score) {
    case 1:
      return { score, labelKey: "strength.weak" };
    case 2:
      return { score, labelKey: "strength.fair" };
    case 3:
      return { score, labelKey: "strength.good" };
    default:
      return { score, labelKey: "strength.strong" };
  }
}
