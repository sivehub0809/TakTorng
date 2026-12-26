import { t } from "@/lib/i18n";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

function yearInTimeZone(date: Date, timeZone?: string): number {
  if (!timeZone) return date.getFullYear();
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(date),
  );
}

/**
 * Compact feed timestamp: "just now", "5m", "3h", "2d", then a short date.
 * `now` is passed in so rows can refresh together and SSR stays deterministic
 * for a given request. Pass a `timeZone` (e.g. "UTC") when the value must be
 * identical on the server and in the browser before hydration finishes.
 */
export function formatPostTime(iso: string, now: number, timeZone?: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";

  const diff = Math.max(0, now - then);
  if (diff < MINUTE) return t("time.justNow");
  if (diff < HOUR) return t("time.minutesShort", { n: Math.floor(diff / MINUTE) });
  if (diff < DAY) return t("time.hoursShort", { n: Math.floor(diff / HOUR) });
  if (diff < WEEK) return t("time.daysShort", { n: Math.floor(diff / DAY) });

  const date = new Date(then);
  const sameYear = yearInTimeZone(date, timeZone) === yearInTimeZone(new Date(now), timeZone);
  return date.toLocaleDateString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
