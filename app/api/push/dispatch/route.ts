import { createHash, timingSafeEqual } from "node:crypto";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { sendNotification, setVapidDetails } from "web-push";

import { composePushNotification, parsePushEvent } from "@/lib/push/dispatch";
import { getSupabaseConfig } from "@/lib/supabase/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 65536;
const SEND_CONCURRENCY = 10;

interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function safeEqual(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function getVapidConfig() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = process.env.VAPID_SUBJECT?.trim() ?? "";
  const dispatchSecret = process.env.PUSH_DISPATCH_SECRET?.trim() ?? "";
  return { publicKey, privateKey, subject, dispatchSecret };
}

function parseRows(data: unknown): SubscriptionRow[] {
  if (!Array.isArray(data)) return [];
  const rows: SubscriptionRow[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.endpoint !== "string" ||
      typeof row.p256dh !== "string" ||
      typeof row.auth !== "string"
    ) {
      continue;
    }
    if (!row.endpoint || !row.p256dh || !row.auth || seen.has(row.endpoint)) continue;
    seen.add(row.endpoint);
    rows.push({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth });
  }
  return rows;
}

async function sendInBatches(
  rows: SubscriptionRow[],
  payload: string,
  urgency: "high" | "normal",
): Promise<{ delivered: number; failed: number; expired: string[] }> {
  let delivered = 0;
  let failed = 0;
  const expired: string[] = [];

  for (let start = 0; start < rows.length; start += SEND_CONCURRENCY) {
    const batch = rows.slice(start, start + SEND_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (row) => {
        try {
          await sendNotification(
            { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
            payload,
            { TTL: 60 * 60 * 24, urgency, timeout: 10000 },
          );
          return { ok: true as const, endpoint: row.endpoint, expired: false };
        } catch (error) {
          const statusCode =
            typeof error === "object" && error !== null && "statusCode" in error
              ? Number((error as { statusCode?: unknown }).statusCode)
              : 0;
          return {
            ok: false as const,
            endpoint: row.endpoint,
            expired: statusCode === 404 || statusCode === 410,
          };
        }
      }),
    );
    for (const result of results) {
      if (result.ok) delivered += 1;
      else {
        failed += 1;
        if (result.expired) expired.push(result.endpoint);
      }
    }
  }

  return { delivered, failed, expired };
}

/**
 * Secret-protected push sender called by database triggers through pg_net.
 * Uses the public Supabase anon key plus secret-gated RPCs (never a service
 * role key) to look up subscriptions, send Web Push notifications and prune
 * endpoints that the push service reports as gone.
 */
export async function POST(request: NextRequest) {
  const { publicKey, privateKey, subject, dispatchSecret } = getVapidConfig();
  if (!dispatchSecret) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!bearer || !safeEqual(bearer[1], dispatchSecret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!publicKey || !privateKey || !subject) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const event = parsePushEvent(parsedBody);
  if (!event) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const supabaseConfig = getSupabaseConfig();
  if (!supabaseConfig) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const supabase = createSupabaseClient(supabaseConfig.url, supabaseConfig.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data: subscriptionData, error: lookupError } = await supabase.rpc(
    "push_dispatch_subscriptions",
    { p_secret: dispatchSecret, p_user_ids: event.recipientIds },
  );
  if (lookupError) {
    console.error("[push/dispatch] subscription lookup failed");
    return NextResponse.json({ error: "lookup_failed" }, { status: 500 });
  }

  const rows = parseRows(subscriptionData);
  if (rows.length === 0) {
    return NextResponse.json({ ok: true, delivered: 0, failed: 0, removed: 0 });
  }

  const notification = composePushNotification(event);
  const payload = JSON.stringify(notification);
  try {
    setVapidDetails(subject, publicKey, privateKey);
  } catch {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const { delivered, failed, expired } = await sendInBatches(
    rows,
    payload,
    event.type === "chat_message" ? "high" : "normal",
  );

  if (expired.length > 0) {
    try {
      const { error: cleanupError } = await supabase.rpc("push_dispatch_delete_endpoints", {
        p_secret: dispatchSecret,
        p_endpoints: expired,
      });
      if (cleanupError) console.error("[push/dispatch] expired endpoint cleanup failed");
    } catch {
      console.error("[push/dispatch] expired endpoint cleanup failed");
    }
  }

  return NextResponse.json({
    ok: true,
    delivered,
    failed,
    removed: expired.length,
  });
}
