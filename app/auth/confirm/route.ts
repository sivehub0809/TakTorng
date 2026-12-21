import type { NextRequest } from "next/server";

import { handleAuthCallback } from "@/lib/auth/callback";

/** Email verification / confirmation links land here, then continue to home. */
export async function GET(request: NextRequest) {
  return handleAuthCallback(request, { next: "/", onFailure: "/login?error=link" });
}
