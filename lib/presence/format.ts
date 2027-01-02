import { t } from "@/lib/i18n";

/** A visible tab heartbeats every 20s; a slightly larger window avoids flicker. */
export const PRESENCE_HEARTBEAT_MS = 20_000;
export const PRESENCE_ONLINE_MS = 65_000;

export interface PresenceState {
  /** False when the server has no timestamp for this user yet. */
  known: boolean;
  online: boolean;
  lastSeenAt: string | null;
  label: string | null;
}

/** Client/server shared derivation of online vs last-seen copy. */
export function derivePresence(
  lastSeenAt: string | null | undefined,
  now: number,
): PresenceState {
  if (!lastSeenAt) return { known: false, online: false, lastSeenAt: null, label: null };
  const time = Date.parse(lastSeenAt);
  if (!Number.isFinite(time)) return { known: false, online: false, lastSeenAt: null, label: null };

  const elapsed = Math.max(0, now - time);
  if (elapsed <= PRESENCE_ONLINE_MS) {
    return {
      known: true,
      online: true,
      lastSeenAt,
      label: t("presence.online"),
    };
  }

  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) {
    return { known: true, online: false, lastSeenAt, label: t("presence.lastSeenNow") };
  }
  if (minutes < 60) {
    return {
      known: true,
      online: false,
      lastSeenAt,
      label: t("presence.lastSeenMinutes", { count: minutes }),
    };
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return {
      known: true,
      online: false,
      lastSeenAt,
      label: t("presence.lastSeenHours", { count: hours }),
    };
  }
  const days = Math.floor(hours / 24);
  return {
    known: true,
    online: false,
    lastSeenAt,
    label: t("presence.lastSeenDays", { count: days }),
  };
}
