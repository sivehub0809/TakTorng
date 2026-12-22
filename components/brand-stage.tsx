import type { ReactNode } from "react";

import { Logo } from "@/components/logo";
import { cn } from "@/lib/cn";

interface BrandStageProps {
  /** Extra classes for the logo wrapper (used by the welcome spring). */
  logoClassName?: string;
  /** Extra classes for the greeting / brand text. */
  textClassName?: string;
  children: ReactNode;
}

/**
 * Shared logo + text stage used by the session splash and the welcome screen.
 * Both screens render the logo at exactly the same viewport position, so the
 * splash can hand off to the welcome without the mark jumping or flashing.
 */
export function BrandStage({ logoClassName, textClassName, children }: BrandStageProps) {
  return (
    <span className="flex w-full flex-col items-center">
      <span className={cn("flex shrink-0 items-center justify-center", logoClassName)}>
        <Logo size={112} />
      </span>
      <span className="mt-6 flex h-24 w-full items-start justify-center px-1 text-center">
        <span className={cn("block max-w-full break-words", textClassName)}>{children}</span>
      </span>
    </span>
  );
}
