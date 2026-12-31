import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PushedScreen } from "@/components/app/pushed-screen";
import { EncryptionSettingsScreen } from "@/components/e2ee/encryption-settings-screen";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.encryption") };

/** Pushed encryption settings screen: key status, devices, recovery and reset. */
export default async function EncryptionSettingsPage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  return (
    <PushedScreen title={t("encryption.title")} fallbackHref="/profile">
      <main className="flex flex-1 flex-col">
        <EncryptionSettingsScreen />
      </main>
    </PushedScreen>
  );
}
