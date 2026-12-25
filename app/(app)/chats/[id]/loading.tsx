import { ArrowLeftIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

/** Chat-thread-shaped skeleton while /chats/[id] loads. */
export default function ChatThreadLoading() {
  return (
    <div
      className="screen-slide flex h-dvh flex-1 flex-col overflow-hidden bg-background"
      aria-busy="true"
    >
      <header className="shrink-0 border-b border-border/60 bg-background/85 backdrop-blur-xl">
        <div className="relative flex h-14 items-center gap-2 pr-3 pl-14">
          <span className="absolute top-1/2 left-1.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-foreground">
            <ArrowLeftIcon className="h-5 w-5" />
          </span>
          <div aria-hidden="true" className="h-9 w-9 shrink-0 rounded-full bg-surface" />
          <div aria-hidden="true" className="min-w-0 flex-1">
            <div className="h-3.5 w-28 rounded-full bg-surface" />
            <div className="mt-1.5 h-2.5 w-20 rounded-full bg-surface" />
          </div>
        </div>
      </header>
      <span role="status" className="sr-only">
        {t("chat.loading")}
      </span>
      <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-3">
        <div className="flex justify-start">
          <div className="h-12 w-3/5 rounded-2xl rounded-bl-md bg-surface" />
        </div>
        <div className="flex justify-end">
          <div className="h-12 w-2/5 rounded-2xl rounded-br-md bg-surface" />
        </div>
        <div className="flex justify-start">
          <div className="h-12 w-2/3 rounded-2xl rounded-bl-md bg-surface" />
        </div>
        <div className="flex justify-end">
          <div className="h-12 w-1/2 rounded-2xl rounded-br-md bg-surface" />
        </div>
        <div className="flex justify-start">
          <div className="h-12 w-1/3 rounded-2xl rounded-bl-md bg-surface" />
        </div>
      </div>
      <div
        aria-hidden="true"
        className="shrink-0 border-t border-border/60 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-end gap-2">
          <div className="h-11 min-w-0 flex-1 rounded-2xl bg-surface" />
          <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
        </div>
      </div>
    </div>
  );
}
