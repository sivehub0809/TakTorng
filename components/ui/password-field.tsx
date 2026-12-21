"use client";

import { useState, type InputHTMLAttributes, type ReactNode } from "react";

import { EyeIcon, EyeOffIcon } from "@/components/ui/icons";
import { TextField, type HintTone } from "@/components/ui/text-field";
import { t } from "@/lib/i18n";

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "type"> {
  id: string;
  label: string;
  error?: string | null;
  hint?: ReactNode;
  hintTone?: HintTone;
}

/**
 * Pill password input with a working show / hide eye toggle.
 * The toggle is a 44×44px button inside the field.
 */
export function PasswordField({
  id,
  label,
  error,
  hint,
  hintTone,
  ...props
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const toggleLabel = t(visible ? "a11y.hidePassword" : "a11y.showPassword");

  return (
    <TextField
      {...props}
      id={id}
      label={label}
      error={error}
      hint={hint}
      hintTone={hintTone}
      type={visible ? "text" : "password"}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={toggleLabel}
          aria-pressed={visible}
          aria-controls={id}
          title={toggleLabel}
          className="press flex h-11 w-11 items-center justify-center rounded-full text-muted hover:text-foreground"
        >
          {visible ? <EyeOffIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
        </button>
      }
    />
  );
}
