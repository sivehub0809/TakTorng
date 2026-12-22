import type { Metadata } from "next";

import { ComingSoon } from "@/components/app/coming-soon";
import { UsersIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("meta.people") };

/** Phase B1 placeholder: replaced by the real people list in phase B2. */
export default function PeoplePage() {
  return (
    <ComingSoon
      title="nav.people"
      heading="comingSoon.peopleTitle"
      body="comingSoon.peopleBody"
      icon={<UsersIcon className="h-9 w-9" />}
    />
  );
}
