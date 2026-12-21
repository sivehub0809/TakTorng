import type { Metadata } from "next";

import { AuthHeader } from "@/components/auth/auth-header";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.privacy") };

export default function PrivacyPage() {
  return (
    <main className="flex flex-1 flex-col px-6 pt-5 pb-10">
      <AuthHeader backHref="/login" />

      <article className="mt-6 flex flex-col gap-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("privacy.title")}</h1>
        <p className="text-base leading-relaxed text-muted">{t("privacy.intro")}</p>

        <section className="flex flex-col gap-1.5">
          <h2 className="text-base font-semibold text-foreground">{t("privacy.collectTitle")}</h2>
          <p className="text-base leading-relaxed text-muted">{t("privacy.collectBody")}</p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="text-base font-semibold text-foreground">{t("privacy.useTitle")}</h2>
          <p className="text-base leading-relaxed text-muted">{t("privacy.useBody")}</p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="text-base font-semibold text-foreground">{t("privacy.choicesTitle")}</h2>
          <p className="text-base leading-relaxed text-muted">{t("privacy.choicesBody")}</p>
        </section>
      </article>
    </main>
  );
}
