import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseConfig } from "./config";
import { SUPABASE_COOKIE_OPTIONS } from "./cookie-options";

let browserClient: SupabaseClient | undefined;

/**
 * Browser-side Supabase client (anon key only, session stored in cookies).
 * Reused across the tab so auth state listeners and PKCE state stay in sync.
 */
export function createClient(): SupabaseClient {
  if (browserClient) return browserClient;

  const config = getSupabaseConfig();
  if (!config) {
    throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local.");
  }

  browserClient = createBrowserClient(config.url, config.anonKey, {
    cookieOptions: SUPABASE_COOKIE_OPTIONS,
  });
  return browserClient;
}
