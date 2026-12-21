import type { ReactNode } from "react";

/** Shared wrapper for the auth screens; the root layout supplies the column and 100dvh. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col">{children}</div>;
}
