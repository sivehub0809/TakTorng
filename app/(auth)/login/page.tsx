import type { Metadata } from "next";

import { LoginForm } from "@/components/auth/login-form";
import { Logo } from "@/components/logo";
import { t, type MessageKey } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.login") };

interface LoginPageProps {
  searchParams: Promise<{ error?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const initialError: MessageKey | null = params.error === "link" ? "errors.linkInvalid" : null;

  return (
    <main className="relative flex flex-1 flex-col overflow-hidden px-6 pt-10 pb-10">
      {/* Soft blue gradient circle at the top */}
      <div
        aria-hidden="true"
        className="glow-circle pointer-events-none absolute -top-24 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full"
      />

      <div className="relative flex justify-center">
        <Logo size={128} />
      </div>

      <div className="relative mt-8 flex flex-col">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("login.title")}</h1>
        <p className="mt-1.5 text-base text-muted">{t("login.subtitle")}</p>
        <div className="mt-6">
          <LoginForm initialError={initialError} />
        </div>
      </div>
    </main>
  );
}
