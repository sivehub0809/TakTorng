import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8192;

interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  previousEndpoint: string | null;
}

function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const endpoint = value.trim();
  if (endpoint.length < 1 || endpoint.length > 2048) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isKey(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= maxLength;
}

function parseJsonBody(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseSubscriptionInput(body: unknown): SubscriptionInput | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const subscription = record.subscription;
  if (typeof subscription !== "object" || subscription === null || Array.isArray(subscription)) {
    return null;
  }
  const sub = subscription as Record<string, unknown>;
  const keys = sub.keys;
  if (typeof keys !== "object" || keys === null || Array.isArray(keys)) return null;
  const keyRecord = keys as Record<string, unknown>;
  if (!isPushEndpoint(sub.endpoint)) return null;
  if (!isKey(keyRecord.p256dh, 512) || !isKey(keyRecord.auth, 256)) return null;

  let previousEndpoint: string | null = null;
  if (record.previousEndpoint !== undefined && record.previousEndpoint !== null) {
    if (!isPushEndpoint(record.previousEndpoint)) return null;
    previousEndpoint = record.previousEndpoint.trim();
  }

  return {
    endpoint: sub.endpoint.trim(),
    p256dh: keyRecord.p256dh,
    auth: keyRecord.auth,
    previousEndpoint,
  };
}

async function readRawBody(request: NextRequest): Promise<string | null> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return null;
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return null;
  return raw;
}

async function getSignedInClient() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return { supabase: null, user: null };
    return { supabase, user };
  } catch {
    return { supabase: null, user: null };
  }
}

/** Save (or reassign) this device's push subscription for the signed-in user. */
export async function POST(request: NextRequest) {
  const raw = await readRawBody(request);
  if (raw === null) {
    return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  }
  const input = parseSubscriptionInput(parseJsonBody(raw));
  if (!input) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const { supabase, user } = await getSignedInClient();
  if (!supabase || !user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 300);
  const { error } = await supabase.rpc("upsert_push_subscription", {
    p_endpoint: input.endpoint,
    p_p256dh: input.p256dh,
    p_auth: input.auth,
    p_user_agent: userAgent || null,
  });
  if (error) {
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  if (input.previousEndpoint && input.previousEndpoint !== input.endpoint) {
    try {
      await supabase.rpc("delete_push_subscription", { p_endpoint: input.previousEndpoint });
    } catch {
      // The new endpoint is saved; stale-endpoint cleanup is best effort.
    }
  }

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}

/** Remove this device's subscription row for the signed-in user. */
export async function DELETE(request: NextRequest) {
  const raw = await readRawBody(request);
  if (raw === null) {
    return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  }
  const body = parseJsonBody(raw);
  const endpoint =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>).endpoint
      : undefined;
  if (!isPushEndpoint(endpoint)) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const { supabase, user } = await getSignedInClient();
  if (!supabase || !user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { error } = await supabase.rpc("delete_push_subscription", {
    p_endpoint: endpoint.trim(),
  });
  if (error) {
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
