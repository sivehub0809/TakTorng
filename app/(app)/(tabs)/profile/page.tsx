import type { Metadata } from "next";

import { ComingSoon } from "@/components/app/coming-soon";
import { UserIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.profile") };

/** Phase B1 placeholder: replaced by the real profile tab in phase B2. */
export default function ProfilePage() {
  return (
    <ComingSoon
      title="nav.profile"
      heading="comingSoon.profileTitle"
      body="comingSoon.profileBody"
      icon={<UserIcon className="h-9 w-9" />}
    />
  );
}
