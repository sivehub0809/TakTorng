/**
 * One-shot handshake between the auth screens and the feed welcome overlay.
 *
 * A password login or an immediately-confirmed signup queues a welcome in
 * sessionStorage before navigating to "/", so the overlay runs once per login
 * and never on a later refresh. Email confirmation links arrive with
 * `?welcome=1` instead: a freshly loaded document cannot write sessionStorage
 * before the feed renders, so the overlay consumes that query and clears it
 * immediately — a refresh of the same tab stays quiet too.
 *
 * The in-memory flags cover browsers where sessionStorage is unavailable and
 * let the splash know a welcome is already on screen without another storage
 * read.
 */

const PENDING_KEY = "taktorng:welcome-pending";
const URL_PARAM = "welcome";

let requestedInMemory = false;
let active = false;

function readPending(): boolean {
  try {
    return window.sessionStorage.getItem(PENDING_KEY) === "1";
  } catch {
    return false;
  }
}

/** Queue the welcome for the next feed mount (login / immediate signup). */
export function requestWelcome(): void {
  requestedInMemory = true;
  try {
    window.sessionStorage.setItem(PENDING_KEY, "1");
  } catch {
    // Storage disabled: the in-memory flag still covers this navigation.
  }
}

/** True while a queued welcome has not been consumed yet. */
export function hasPendingWelcome(): boolean {
  if (typeof window === "undefined") return false;
  return requestedInMemory || readPending();
}

/** Consumes the queued welcome and reports whether one was waiting. */
export function consumePendingWelcome(): boolean {
  const pending = hasPendingWelcome();
  requestedInMemory = false;
  try {
    window.sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing else to clean up.
  }
  return pending;
}

/** Marks the overlay as on screen so the session splash stays hidden. */
export function setWelcomeActive(value: boolean): void {
  active = value;
}

export function isWelcomeActive(): boolean {
  return active;
}

/** True for the email-confirmation redirect (`/?welcome=1`). */
export function welcomeRequestedByUrl(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get(URL_PARAM) === "1";
}

/**
 * Removes the one-shot query marker without a navigation, so refreshing or
 * sharing the address afterwards does not replay the welcome.
 */
export function clearWelcomeUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has(URL_PARAM)) return;
  url.searchParams.delete(URL_PARAM);
  const next = `${url.pathname}${url.search}${url.hash}`;
  try {
    window.history.replaceState(window.history.state, "", next);
  } catch {
    // If the history API is unavailable the overlay still runs once per load.
  }
}
