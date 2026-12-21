"use client";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { getPasswordStrength, type PasswordScore } from "@/lib/password-strength";

interface PasswordStrengthProps {
  password: string;
}

const BAR_FILL: Record<PasswordScore, string> = {
  0: "bg-danger",
  1: "bg-danger",
  2: "bg-warning",
  3: "bg-primary",
  4: "bg-success",
};

const LABEL_TONE: Record<PasswordScore, string> = {
  0: "text-danger",
  1: "text-danger",
  2: "text-warning",
  3: "text-primary",
  4: "text-success",
};

/**
 * Live password strength hint: four bars (animated with transform only) and a
 * short label. Hidden while the field is empty.
 */
export function PasswordStrength({ password }: PasswordStrengthProps) {
  if (!password) return null;

  const { score, labelKey } = getPasswordStrength(password);

  return (
    <div className="flex flex-col gap-1.5 px-1">
      <div className="flex gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
            <span
              className={cn("strength-bar block h-full w-full rounded-full", BAR_FILL[score])}
              data-filled={index < score ? "true" : "false"}
            />
          </span>
        ))}
      </div>
      <p className={cn("text-sm leading-snug", LABEL_TONE[score])}>
        <span className="sr-only">{t("strength.label")}: </span>
        {t(labelKey)}
      </p>
    </div>
  );
}
