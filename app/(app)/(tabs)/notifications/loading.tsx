import { ScreenHeader } from "@/components/app/screen-header";
import { NotificationButton } from "@/components/push/notification-button";
import { t } from "@/lib/i18n";

/** Notification-shaped skeleton while the inbox tab loads. */
export default function NotificationsLoading() {
  return (
    <main
      className="flex flex-1 flex-col pb-[calc(6rem_+env(safe-area-inset-bottom))]"
      aria-busy="true"
    >
      <ScreenHeader title={t("nav.notifications")} right={<NotificationButton />} />
      <span role="status" className="sr-only">
        {t("notifications.loading")}
      </span>
      <div aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className="flex items-start gap-3 border-b border-border/60 px-4 py-3"
          >
            <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
            <div className="min-w-0 flex-1">
              <div className="h-3.5 w-3/4 rounded-full bg-surface" />
              <div className="mt-2 h-3 w-14 rounded-full bg-surface" />
              <div className="mt-2.5 h-12 w-full rounded-xl bg-surface" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
