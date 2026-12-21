import type { CookieOptions } from "@supabase/ssr";

/**
 * Shared cookie flags for every Supabase client (browser, server, proxy and
 * auth callbacks) so session cookies always agree.
 *
 * - `secure` in production: never sent over plain HTTP.
 * - `sameSite: "lax"`: not attached to cross-site POSTs (CSRF hardening) while
 *   still allowing top-level navigations back from email links.
 * - `httpOnly` stays false because the browser client reads the session cookie
 *   for the splash session check; the cookie holds a signed JWT pair, not a
 *   long-lived secret.
 */
export const SUPABASE_COOKIE_OPTIONS: CookieOptions = {
  path: "/",
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
};
