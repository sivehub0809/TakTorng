import { ScreenHeader } from "@/components/app/screen-header";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { t } from "@/lib/i18n";

/** Profile-shaped skeleton while /u/[username] loads. */
export default function UserProfileLoading() {
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background" aria-busy="true">
      <ScreenHeader title={t("meta.profile")} />
      <span role="status" className="sr-only">
        {t("feed.loadingMore")}
      </span>
      <div aria-hidden="true" className="flex flex-col items-center px-6 pt-6 pb-5">
        <div className="h-[84px] w-[84px] rounded-full bg-surface" />
        <div className="mt-4 h-5 w-36 rounded-full bg-surface" />
        <div className="mt-2 h-3.5 w-24 rounded-full bg-surface" />
        <div className="mt-4 h-3.5 w-48 rounded-full bg-surface" />
      </div>
      <div className="border-t border-border/60">
        <PostSkeleton />
        <PostSkeleton />
        <PostSkeleton />
      </div>
    </div>
  );
}
