import type { SupabaseClient } from "@supabase/supabase-js";

const READ_COLUMNS = "id";

/**
 * Mark one notification as read. RLS limits the update to the caller's own
 * rows, and matching recipient_id client-side is a second line of defence.
 * Already-read rows are left untouched.
 */
export async function markNotificationRead(
  supabase: SupabaseClient,
  recipientId: string,
  notificationId: string,
): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("recipient_id", recipientId)
    .is("read_at", null)
    .select(READ_COLUMNS);
  if (error) throw error;
}

/** Mark every unread notification of the caller as read in one update. */
export async function markAllNotificationsRead(
  supabase: SupabaseClient,
  recipientId: string,
): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", recipientId)
    .is("read_at", null)
    .select(READ_COLUMNS);
  if (error) throw error;
}
