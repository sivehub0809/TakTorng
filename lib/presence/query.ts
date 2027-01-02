import type { SupabaseClient } from "@supabase/supabase-js";

/** Presence row returned by PostgREST / Realtime. */
export interface PresenceRow {
  user_id: string;
  last_seen_at: string;
}

/** Read the last-seen timestamps for a set of user ids (RLS: signed-in read). */
export async function fetchPresenceRows(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<PresenceRow[]> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("user_presence")
    .select("user_id,last_seen_at")
    .in("user_id", ids);
  if (error) throw error;
  if (!Array.isArray(data)) return [];
  const rows: PresenceRow[] = [];
  for (const item of data as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.user_id === "string" && typeof row.last_seen_at === "string") {
      rows.push({ user_id: row.user_id, last_seen_at: row.last_seen_at });
    }
  }
  return rows;
}

/** Update the caller's presence heartbeat; returns the server timestamp. */
export async function touchPresence(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.rpc("touch_user_presence");
  if (error) throw error;
  if (typeof data === "string") return data;
  return null;
}
