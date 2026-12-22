/**
 * Session-history depth tracking for pushed screens.
 *
 * Next's App Router history entries don't expose their position, so "can I go
 * back inside the app?" cannot be answered with history.length (which counts
 * other sites and blank tabs). Stamping pushState/replaceState entries with a
 * per-document index lets a pushed screen tell an in-app arrival from a cold
 * deep link and fall back to its parent tab in the latter case.
 */

const INDEX_KEY = "__taktorngHistoryIndex";
const PATCH_FLAG = "__taktorngHistoryPatched";

type HistoryWithFlags = History & { [PATCH_FLAG]?: boolean };

function readIndex(): number {
  const state: unknown = window.history.state;
  if (!state || typeof state !== "object") return 0;
  const value = (state as Record<string, unknown>)[INDEX_KEY];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function withIndex(state: unknown, index: number): Record<string, unknown> {
  if (state && typeof state === "object" && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), [INDEX_KEY]: index };
  }
  return { [INDEX_KEY]: index };
}

/** Installs the tracker once; safe to call from an effect or on every mount. */
export function installHistoryTracker(): void {
  if (typeof window === "undefined") return;
  const history = window.history as HistoryWithFlags;
  if (history[PATCH_FLAG]) return;
  history[PATCH_FLAG] = true;

  let index = readIndex();
  const originalPush = history.pushState.bind(history);
  const originalReplace = history.replaceState.bind(history);

  // Stamp the entry the page loaded on as index 0.
  originalReplace(withIndex(history.state, index), "");

  history.pushState = function pushState(data: unknown, unused: string, url?: string | URL | null) {
    index += 1;
    originalPush(withIndex(data, index), unused, url);
  };

  history.replaceState = function replaceState(data: unknown, unused: string, url?: string | URL | null) {
    originalReplace(withIndex(data, index), unused, url);
  };

  // Browser back/forward lands on an entry stamped with its own index.
  window.addEventListener("popstate", () => {
    index = readIndex();
  });
}

/** True when an earlier page of this app is behind the current entry. */
export function canGoBackInApp(): boolean {
  if (typeof window === "undefined") return false;
  return readIndex() > 0;
}
