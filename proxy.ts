import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseConfig } from "@/lib/supabase/config";
import { SUPABASE_COOKIE_OPTIONS } from "@/lib/supabase/cookie-options";

/** Pages that only make sense while signed out. */
const GUEST_ONLY_ROUTES = new Set(["/login", "/signup", "/forgot-password"]);

/** Pages that require a signed-in session. */
const PROTECTED_ROUTES = new Set([
  "/",
  "/search",
  "/notifications",
  "/chats",
  "/people",
  "/profile",
  "/reset-password",
]);

/** Prefix-protected routes (public profiles live under /u/<username>, posts under /p/<id>, settings under /settings/). */
const PROTECTED_PREFIXES = ["/u/", "/p/", "/chats/", "/settings/"];

function isProtectedPath(pathname: string): boolean {
  return (
    PROTECTED_ROUTES.has(pathname) ||
    PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

const AUTH_CACHE_HEADERS = ["cache-control", "expires", "pragma"] as const;

function redirectWithAuthHeaders(url: URL, source: NextResponse): NextResponse {
  const redirect = NextResponse.redirect(url);
  source.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  for (const name of AUTH_CACHE_HEADERS) {
    const value = source.headers.get(name);
    if (value) redirect.headers.set(name, value);
  }
  return redirect;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const config = getSupabaseConfig();

  // Without Supabase credentials the root layout shows a friendly setup
  // screen and auth routes are never rendered, so there is nothing to guard.
  if (!config) return NextResponse.next();

  let response = NextResponse.next({ request });

  const supabase = createServerClient(config.url, config.anonKey, {
    cookieOptions: SUPABASE_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Always ask the Auth server who this is — never trust the raw cookie value.
  let isSignedIn = false;
  try {
    const { data, error } = await supabase.auth.getUser();
    isSignedIn = !error && Boolean(data.user);
  } catch {
    isSignedIn = false;
  }

  if (isSignedIn && GUEST_ONLY_ROUTES.has(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return redirectWithAuthHeaders(url, response);
  }

  if (!isSignedIn && isProtectedPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return redirectWithAuthHeaders(url, response);
  }

  // Return the response built inside setAll so refreshed session cookies
  // are written back to the browser.
  return response;
}

export const config = {
  matcher: [
    /*
     * Run on every page and server action, but skip static assets, the image
     * optimizer and metadata files.
     */
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|webmanifest)$).*)",
  ],
};
