import type { Metadata } from "next";

import { AuthHeader } from "@/components/auth/auth-header";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { KeyIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.resetPassword") };

export default function ResetPasswordPage() {
  return (
    <main className="flex flex-1 flex-col px-6 pt-5 pb-10">
      <AuthHeader />

      <div className="mt-6 flex flex-col">
        <div className="glow-circle flex h-16 w-16 items-center justify-center rounded-full">
          <KeyIcon className="h-7 w-7 text-primary" />
        </div>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-foreground">{t("reset.title")}</h1>
        <p className="mt-1.5 text-base leading-relaxed text-muted">{t("reset.subtitle")}</p>

        <div className="mt-6">
          <ResetPasswordForm />
        </div>
      </div>
    </main>
  );
}
