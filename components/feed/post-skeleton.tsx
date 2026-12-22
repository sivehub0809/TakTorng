/** Skeleton that mirrors the real post row layout so nothing jumps. */
export function PostSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-3 border-b border-border/60 px-4 py-3.5">
      <div className="h-10 w-10 shrink-0 rounded-full bg-surface" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 pt-0.5">
          <div className="h-3.5 w-24 rounded-full bg-surface" />
          <div className="h-3 w-16 rounded-full bg-surface" />
        </div>
        <div className="mt-2.5 space-y-1.5">
          <div className="h-3.5 w-full rounded-full bg-surface" />
          <div className="h-3.5 w-2/3 rounded-full bg-surface" />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <div className="h-10 w-12 rounded-full bg-surface" />
        </div>
      </div>
    </div>
  );
}
