import { headers } from "next/headers";

/**
 * Works out the public origin of the current request so auth emails can
 * redirect back to this deployment (localhost in dev, the real domain in prod).
 *
 * Security notes:
 *  - `NEXT_PUBLIC_SITE_URL` (optional) pins the canonical origin when set.
 *  - The Host / X-Forwarded-Host values are format-checked before use so header
 *    injection cannot smuggle arbitrary characters into the origin.
 *  - The `Origin` header is only trusted when its host matches the request host.
 */
const HOST_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?::\d{1,5})?$|^\[[0-9a-f:]+\](?::\d{1,5})?$/i;

function parseHttpOrigin(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;

  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | null): string | null {
  const first = value?.split(",")[0]?.trim();
  return first ? first : null;
}

export async function getSiteOrigin(): Promise<string> {
  const pinned = parseHttpOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (pinned) return pinned;

  const headerStore = await headers();

  const hostHeader =
    firstHeaderValue(headerStore.get("x-forwarded-host")) ?? firstHeaderValue(headerStore.get("host"));
  const host = hostHeader && HOST_PATTERN.test(hostHeader) ? hostHeader.toLowerCase() : null;

  const originHeader = parseHttpOrigin(headerStore.get("origin"));
  if (originHeader && host && hostOf(originHeader) === host) {
    return originHeader;
  }

  if (host) {
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    const forwardedProto = firstHeaderValue(headerStore.get("x-forwarded-proto"))?.toLowerCase();
    const proto =
      forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : isLocal ? "http" : "https";
    const parsed = parseHttpOrigin(`${proto}://${host}`);
    if (parsed) return parsed;
  }

  return "http://localhost:3000";
}
