import { t } from "@/lib/i18n";

/**
 * Full-screen message shown instead of the app when the Supabase URL or
 * anon key is missing from the environment.
 */
export function ConfigMissing() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-page px-6 py-12 text-foreground">
      <div className="w-full max-w-md rounded-3xl border border-border bg-background p-8 text-center">
        <div
          aria-hidden="true"
          className="mx-auto mb-5 h-14 w-14 rounded-2xl border border-border bg-surface"
        />
        <h1 className="text-xl font-bold tracking-tight text-foreground">{t("config.title")}</h1>
        <p className="mt-2 text-base leading-relaxed text-muted">{t("config.body")}</p>
        <p className="mt-4 rounded-2xl bg-surface px-4 py-3 font-mono text-sm leading-relaxed break-words text-foreground">
          {t("config.envKeys")}
        </p>
      </div>
    </main>
  );
}
