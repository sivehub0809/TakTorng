import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Public VAPID key for browser push subscriptions (also used by the service
 * worker when the browser rotates a subscription). The private key never
 * leaves the server.
 */
export async function GET() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = process.env.VAPID_SUBJECT?.trim() ?? "";
  const configured = Boolean(publicKey && privateKey && subject);

  return NextResponse.json(
    { publicKey: configured ? publicKey : null, configured },
    { headers: { "Cache-Control": "no-store" } },
  );
}
