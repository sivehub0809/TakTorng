import type { ReactNode } from "react";

interface ScreenHeaderProps {
  title: string;
  left?: ReactNode;
  right?: ReactNode;
}

/** Frosted sticky header with a bold, centered screen title. */
export function ScreenHeader({ title, left, right }: ScreenHeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur-xl">
      <div className="relative flex h-14 items-center justify-center px-14">
        {left ? (
          <div className="absolute top-1/2 left-1.5 -translate-y-1/2">{left}</div>
        ) : null}
        <h1 className="truncate text-lg font-bold tracking-tight text-foreground">{title}</h1>
        {right ? (
          <div className="absolute top-1/2 right-1.5 -translate-y-1/2">{right}</div>
        ) : null}
      </div>
    </header>
  );
}
