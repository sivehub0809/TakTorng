import type { NextRequest } from "next/server";

import { handleAuthCallback } from "@/lib/auth/callback";

/** Password reset links land here, then continue to the reset form. */
export async function GET(request: NextRequest) {
  return handleAuthCallback(request, {
    next: "/reset-password",
    onFailure: "/forgot-password?error=link",
  });
}
