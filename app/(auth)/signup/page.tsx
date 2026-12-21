import type { Metadata } from "next";

import { AuthHeader } from "@/components/auth/auth-header";
import { SignupForm } from "@/components/auth/signup-form";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.signup") };

export default function SignupPage() {
  return (
    <main className="flex flex-1 flex-col px-6 pt-5 pb-10">
      <AuthHeader backHref="/login" />

      <div className="mt-6 flex flex-col">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("signup.title")}</h1>
        <p className="mt-1.5 text-base text-muted">
          {t("signup.subtitle", { appName: t("app.name") })}
        </p>
        <div className="mt-6">
          <SignupForm />
        </div>
      </div>
    </main>
  );
}
