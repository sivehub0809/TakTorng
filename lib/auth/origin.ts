import { headers } from "next/headers";

/**
 * Works out the public origin of the current request so auth emails can
 * redirect back to this deployment (localhost in dev, the real domain in prod).
 */
export async function getSiteOrigin(): Promise<string> {
  const headerStore = await headers();

  const origin = headerStore.get("origin");
  if (origin && origin !== "null" && /^https?:\/\//i.test(origin)) {
    return origin.replace(/\/+$/, "");
  }

  const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  if (host) {
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    const proto = headerStore.get("x-forwarded-proto") ?? (isLocal ? "http" : "https");
    return `${proto}://${host}`;
  }

  return "http://localhost:3000";
}
