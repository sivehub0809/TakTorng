"use client";

import { useEffect } from "react";

import { installHistoryTracker } from "@/lib/history-depth";

/** Stamps history entries so pushed screens know whether they can go back. */
export function HistoryTracker() {
  useEffect(() => {
    installHistoryTracker();
  }, []);

  return null;
}
