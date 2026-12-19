/** India has no daylight saving, so IST is always UTC+05:30. */
export const TIME_ZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "Mon, 21 Dec" */
export const formatDateIST = (date: Date) => dateFormat.format(date);
/** "10:15 AM" (add "IST" in patient-facing text) */
export const formatTimeIST = (date: Date) => timeFormat.format(date).replace(/\s/g, " ");

/** Midnight IST on the day containing `date`, plus `addDays` days. */
export function startOfDayIST(date: Date, addDays = 0): Date {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const midnight = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate() + addDays,
  );
  return new Date(midnight - IST_OFFSET_MS);
}

/** Day of the week in IST: 0 = Sunday ... 6 = Saturday. */
export const weekdayIST = (date: Date) => new Date(date.getTime() + IST_OFFSET_MS).getUTCDay();

/** "2026-12-21": the IST calendar date, used as a stable id for a day. */
export function dateKeyIST(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight IST at the start of a "2026-12-21" date key, or null if it is not a real date. */
export function fromDateKeyIST(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return new Date(utc - IST_OFFSET_MS);
}

const dayMonthFormat = new Intl.DateTimeFormat("en-IN", { timeZone: TIME_ZONE, day: "numeric", month: "short" });

/** "21 Dec" */
export const formatDayMonthIST = (date: Date) => dayMonthFormat.format(date);
/** "21 Dec • 10:30 AM IST" */
export const formatSlotIST = (date: Date) => `${formatDayMonthIST(date)} • ${formatTimeIST(date)} IST`;
/** "21 Dec, 10:30 AM" for logs and timelines */
export const formatStampIST = (date: Date) => `${formatDayMonthIST(date)}, ${formatTimeIST(date)}`;
