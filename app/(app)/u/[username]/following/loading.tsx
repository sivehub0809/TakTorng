import { ScreenHeader } from "@/components/app/screen-header";
import { t } from "@/lib/i18n";

/** Follow-list-shaped skeleton while /u/[username]/following loads. */
export default function FollowingLoading() {
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background" aria-busy="true">
      <ScreenHeader title={t("social.followingTitle")} />
      <span role="status" className="sr-only">
        {t("feed.loadingMore")}
      </span>
      <div aria-hidden="true">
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
    </div>
  );
}
