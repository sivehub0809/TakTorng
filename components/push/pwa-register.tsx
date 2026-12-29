"use client";

import { useEffect } from "react";

import { registerServiceWorker } from "@/lib/push/client";

/**
 * Registers the PWA service worker on every page load (including /login) so
 * the app is installable and Web Push can wake it when closed. This never
 * requests notification permission; permission is only requested from the
 * top-right bell button.
 */
export function PwaRegister() {
  useEffect(() => {
    void registerServiceWorker();
  }, []);

  return null;
}
