import { t } from "@/lib/i18n";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * Compact feed timestamp: "just now", "5m", "3h", "2d", then a short date.
 * `now` is passed in so rows can refresh together and SSR stays deterministic
 * for a given request.
 */
export function formatPostTime(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";

  const diff = Math.max(0, now - then);
  if (diff < MINUTE) return t("time.justNow");
  if (diff < HOUR) return t("time.minutesShort", { n: Math.floor(diff / MINUTE) });
  if (diff < DAY) return t("time.hoursShort", { n: Math.floor(diff / HOUR) });
  if (diff < WEEK) return t("time.daysShort", { n: Math.floor(diff / DAY) });

  const date = new Date(then);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
