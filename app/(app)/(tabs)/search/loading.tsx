import { ScreenHeader } from "@/components/app/screen-header";
import { NotificationButton } from "@/components/push/notification-button";
import { t } from "@/lib/i18n";

/** Search-shaped skeleton while the search tab loads. */
export default function SearchLoading() {
  return (
    <main
      className="flex flex-1 flex-col pb-[calc(6rem_+env(safe-area-inset-bottom))]"
      aria-busy="true"
    >
      <ScreenHeader title={t("nav.search")} right={<NotificationButton />} />
      <span role="status" className="sr-only">
        {t("feed.loadingMore")}
      </span>
      <div aria-hidden="true">
        <div className="border-b border-border/60 px-4 pt-3 pb-3">
          <div className="h-12 w-full rounded-full bg-surface" />
          <div className="mt-3 h-11 w-full rounded-full bg-surface" />
        </div>
        <div className="px-4 pt-4 pb-1">
          <div className="h-3.5 w-32 rounded-full bg-surface" />
        </div>
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3"
          >
            <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
            <div className="min-w-0 flex-1">
              <div className="h-3.5 w-28 rounded-full bg-surface" />
              <div className="mt-2 h-3 w-20 rounded-full bg-surface" />
            </div>
            <div className="h-11 w-24 shrink-0 rounded-full bg-surface" />
          </div>
        ))}
      </div>
    </main>
  );
}
