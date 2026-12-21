"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False during SSR and the hydration render, true once React is in control.
 *
 * Form submit buttons wait for this so a click made before hydration can never
 * trigger a native form submission (which would navigate and put the entered
 * password into the URL).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
