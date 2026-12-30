import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const fallbackSupabaseOrigins = "https://*.supabase.co wss://*.supabase.co";

// Lock browser connections to this site and the configured Supabase project.
function getConnectSources(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!raw) return fallbackSupabaseOrigins;

  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallbackSupabaseOrigins;
    return `${url.origin} ${url.protocol === "https:" ? "wss" : "ws"}://${url.host} ${fallbackSupabaseOrigins}`;
  } catch {
    return fallbackSupabaseOrigins;
  }
}

// Public Storage images and videos (feed photos/videos, avatars) are served
// from the configured Supabase project only.
function getImageSources(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const fallback = "https://*.supabase.co";
  if (!raw) return fallback;

  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallback;
    return `${url.origin} ${fallback}`;
  } catch {
    return fallback;
  }
}

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "form-action 'self'",
  "manifest-src 'self'",
  `img-src 'self' data: blob: ${getImageSources()}`,
  // Feed videos are served from the configured Supabase project; blob: covers
  // the composer's local preview before upload.
  `media-src 'self' blob: ${getImageSources()}`,
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  // Next.js inlines the RSC payload and hydration bootstrap, so inline scripts
  // are required. No third-party script origins are allowed.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  `connect-src 'self' ${getConnectSources()}${isDev ? " ws://localhost:* http://localhost:*" : ""}`,
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  ...(isDev
    ? []
    : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Pin the workspace root so Turbopack doesn't walk up to a parent folder.
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    serverActions: {
      // Auth forms only send a few short fields; reject oversized bodies early.
      bodySizeLimit: "256kb",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        // One-time tokens live in these URLs: never send them in a Referer,
        // never cache the response, never index it.
        source: "/auth/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-cache, no-store, must-revalidate, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;
