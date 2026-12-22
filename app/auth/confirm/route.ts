import type { NextRequest } from "next/server";

import { handleAuthCallback } from "@/lib/auth/callback";

/**
 * Email verification / confirmation links land here, then continue to home
 * with the one-shot welcome marker (the redirect clears it again).
 */
export async function GET(request: NextRequest) {
  return handleAuthCallback(request, { next: "/?welcome=1", onFailure: "/login?error=link" });
}
