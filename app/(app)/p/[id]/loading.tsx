import { ScreenHeader } from "@/components/app/screen-header";
import { t } from "@/lib/i18n";

/** Post-screen-shaped skeleton while /p/[id] loads. */
export default function PostLoading() {
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background" aria-busy="true">
      <ScreenHeader title={t("meta.post")} />
      <span role="status" className="sr-only">
        {t("post.loading")}
      </span>
      <div aria-hidden="true">
        <div className="border-b border-border/60 px-4 pt-3.5 pb-3">
          <div className="flex gap-3">
            <div className="h-10 w-10 shrink-0 rounded-full bg-surface" />
            <div className="min-w-0 flex-1">
              <div className="h-3.5 w-32 rounded-full bg-surface" />
              <div className="mt-3 space-y-1.5">
                <div className="h-3.5 w-full rounded-full bg-surface" />
                <div className="h-3.5 w-2/3 rounded-full bg-surface" />
              </div>
              <div className="mt-4 flex gap-3">
                <div className="h-8 w-14 rounded-full bg-surface" />
                <div className="h-8 w-14 rounded-full bg-surface" />
                <div className="h-8 w-11 rounded-full bg-surface" />
              </div>
            </div>
          </div>
        </div>
        <div className="px-4 pt-3 pb-1">
          <div className="h-4 w-28 rounded-full bg-surface" />
        </div>
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex gap-2.5 px-4 py-2.5">
            <div className="h-8 w-8 shrink-0 rounded-full bg-surface" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 pt-0.5">
                <div className="h-3 w-20 rounded-full bg-surface" />
                <div className="h-2.5 w-12 rounded-full bg-surface" />
              </div>
              <div className="mt-2 space-y-1.5">
                <div className="h-3 w-full rounded-full bg-surface" />
                <div className="h-3 w-1/2 rounded-full bg-surface" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
