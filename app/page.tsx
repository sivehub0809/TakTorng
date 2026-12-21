import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LogoutButton } from "@/components/auth/logout-button";
import { Logo } from "@/components/logo";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.home") };

export default async function HomePage() {
  // Without env vars the root layout renders the setup message; don't crash here.
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  // The proxy already guards "/", this is a second line of defence.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, username")
    .eq("id", user.id)
    .maybeSingle();

  const metadataName =
    typeof user.user_metadata?.display_name === "string" ? user.user_metadata.display_name.trim() : "";
  const displayName =
    profile?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name");
  const username =
    profile?.username ??
    (typeof user.user_metadata?.username === "string" ? user.user_metadata.username : null);

  return (
    <main className="flex flex-1 flex-col px-6 pt-6 pb-10">
      <header className="flex items-center gap-2">
        <Logo size={36} />
        <span className="text-base font-semibold tracking-tight text-foreground">
          {t("app.name")}
        </span>
      </header>

      <section className="mt-10 flex flex-1 flex-col">
        <h1 className="text-3xl font-bold tracking-tight break-words text-foreground">
          {t("home.greeting", { name: displayName })}
        </h1>
        {username ? (
          <p className="mt-2 text-base text-muted">{t("home.username", { username })}</p>
        ) : null}

        <div className="mt-8 rounded-3xl border border-border bg-surface p-6">
          <h2 className="text-lg font-semibold text-foreground">{t("home.cardTitle")}</h2>
          <p className="mt-2 text-base leading-relaxed text-muted">
            {t("home.cardBody", { appName: t("app.name") })}
          </p>
        </div>

        <div className="mt-auto pt-10">
          <LogoutButton />
        </div>
      </section>
    </main>
  );
}
