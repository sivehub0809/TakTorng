import type { Metadata } from "next";
import Link from "next/link";

import { AuthHeader } from "@/components/auth/auth-header";
import { ResendVerification } from "@/components/auth/resend-verification";
import { MailIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.checkEmail") };

interface CheckEmailPageProps {
  searchParams: Promise<{ email?: string | string[] }>;
}

export default async function CheckEmailPage({ searchParams }: CheckEmailPageProps) {
  const params = await searchParams;
  const email = typeof params.email === "string" ? params.email.trim().toLowerCase() : "";

  return (
    <main className="flex flex-1 flex-col px-6 pt-5 pb-10">
      <AuthHeader />

      <div className="mt-8 flex flex-col items-center text-center">
        <div className="glow-circle flex h-20 w-20 items-center justify-center rounded-full">
          <MailIcon className="h-8 w-8 text-primary" />
        </div>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-foreground">
          {t("checkEmail.title")}
        </h1>
        <p className="mt-2 max-w-sm text-base leading-relaxed break-words text-muted">
          {email ? t("checkEmail.bodyWithEmail", { email }) : t("checkEmail.bodyNoEmail")}
        </p>
        <p className="mt-2 text-sm text-muted">{t("checkEmail.spamHint")}</p>
      </div>

      <div className="mt-8 flex flex-col gap-3">
        {email ? <ResendVerification email={email} /> : null}

        <Link
          href="/login"
          className="press flex h-12 w-full items-center justify-center rounded-full text-base font-semibold text-primary hover:bg-surface"
        >
          {t("checkEmail.backToLogin")}
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-1 text-sm text-muted">
          <span>{t("checkEmail.wrongEmail")}</span>
          <Link
            href="/signup"
            className="press inline-flex min-h-11 items-center px-1 font-semibold text-primary hover:underline"
          >
            {t("checkEmail.startOver")}
          </Link>
        </div>
      </div>
    </main>
  );
}
