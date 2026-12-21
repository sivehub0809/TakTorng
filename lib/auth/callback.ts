import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseConfig } from "@/lib/supabase/config";
import { SUPABASE_COOKIE_OPTIONS } from "@/lib/supabase/cookie-options";

const OTP_TYPES = ["signup", "invite", "magiclink", "recovery", "email_change", "email"] as const;
type EmailOtpType = (typeof OTP_TYPES)[number];

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && (OTP_TYPES as readonly string[]).includes(value);
}

/** Only allow same-site absolute paths; never `//host` or a full URL. */
function isLocalPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");
}

interface CallbackOptions {
  /** Where to send the user after the link is verified. Must be a local path. */
  next: string;
  /** Where to send the user when the link is invalid, expired or already used. */
  onFailure: string;
}

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Shared handler for the two auth email callbacks.
 *
 * Supports both link styles Supabase can send:
 *  - `?code=...`             (the default email templates, PKCE flow)
 *  - `?token_hash=...&type=` (recommended custom templates — works on any device)
 */
export async function handleAuthCallback(
  request: NextRequest,
  { next, onFailure }: CallbackOptions,
): Promise<NextResponse> {
  const config = getSupabaseConfig();
  const origin = request.nextUrl.origin;

  if (!config) {
    return NextResponse.redirect(new URL("/", origin));
  }

  const safeNext = isLocalPath(next) ? next : "/";
  const safeFailure = isLocalPath(onFailure) ? onFailure : "/login?error=link";

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const providerError = searchParams.get("error") ?? searchParams.get("error_code");

  let pendingCookies: PendingCookie[] = [];
  let cacheHeaders: Record<string, string> = {};

  const supabase = createServerClient(config.url, config.anonKey, {
    cookieOptions: SUPABASE_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        pendingCookies = cookiesToSet;
        cacheHeaders = headers;
      },
    },
  });

  let verified = false;

  try {
    if (!providerError && code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      verified = !error;
    } else if (!providerError && tokenHash && isEmailOtpType(type)) {
      const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
      verified = !error;
    }
  } catch {
    verified = false;
  }

  const destination = new URL(verified ? safeNext : safeFailure, origin);
  if (destination.origin !== origin) {
    return NextResponse.redirect(new URL(safeFailure, origin));
  }

  const response = NextResponse.redirect(destination);

  for (const cookie of pendingCookies) {
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  for (const [key, value] of Object.entries(cacheHeaders)) {
    response.headers.set(key, value);
  }
  // Auth callback responses must never be cached by a CDN or proxy.
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  // Never leak one-time tokens through a Referer header to any later resource.
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");

  return response;
}
