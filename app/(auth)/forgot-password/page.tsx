import type { Metadata } from "next";

import { AuthHeader } from "@/components/auth/auth-header";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { FormMessage } from "@/components/ui/form-message";
import { KeyIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.forgotPassword") };

interface ForgotPasswordPageProps {
  searchParams: Promise<{ error?: string | string[] }>;
}

export default async function ForgotPasswordPage({ searchParams }: ForgotPasswordPageProps) {
  const params = await searchParams;
  const linkExpired = params.error === "link";

  return (
    <main className="flex flex-1 flex-col px-6 pt-5 pb-10">
      <AuthHeader backHref="/login" />

      <div className="mt-6 flex flex-col">
        <div className="glow-circle flex h-16 w-16 items-center justify-center rounded-full">
          <KeyIcon className="h-7 w-7 text-primary" />
        </div>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-foreground">
          {t("forgot.title")}
        </h1>
        <p className="mt-1.5 text-base leading-relaxed text-muted">{t("forgot.subtitle")}</p>

        {linkExpired ? (
          <div className="mt-4">
            <FormMessage tone="error">{t("errors.linkInvalid")}</FormMessage>
          </div>
        ) : null}

        <div className="mt-6">
          <ForgotPasswordForm />
        </div>
      </div>
    </main>
  );
}
