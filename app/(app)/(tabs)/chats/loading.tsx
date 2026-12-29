import { ScreenHeader } from "@/components/app/screen-header";
import { NotificationButton } from "@/components/push/notification-button";
import { t } from "@/lib/i18n";

/** Conversation-list-shaped skeleton while the Chats tab loads. */
export default function ChatsLoading() {
  return (
    <main
      className="flex flex-1 flex-col pb-[calc(6rem_+env(safe-area-inset-bottom))]"
      aria-busy="true"
    >
      <ScreenHeader title={t("nav.chats")} right={<NotificationButton />} />
      <span role="status" className="sr-only">
        {t("chats.loading")}
      </span>
      <div aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className="flex min-h-[72px] items-center gap-3 border-b border-border/60 px-4 py-3"
          >
            <div className="h-12 w-12 shrink-0 rounded-full bg-surface" />
            <div className="min-w-0 flex-1">
              <div className="h-3.5 w-32 max-w-full rounded-full bg-surface" />
              <div className="mt-2 h-3 w-48 max-w-full rounded-full bg-surface" />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <div className="h-2.5 w-8 rounded-full bg-surface" />
              <div className="h-5 w-5 rounded-full bg-surface" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
