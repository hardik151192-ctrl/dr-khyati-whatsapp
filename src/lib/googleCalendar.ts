import "server-only";
import { JWT } from "google-auth-library";
import type { VisitType } from "./database.types";
import { env } from "./env";
import {
  dateKeyIST,
  formatDateIST,
  fromDateKeyIST,
  startOfDayIST,
  TIME_ZONE,
  weekdayIST,
} from "./time";

export type Interval = { start: Date; end: Date };

// --- API access -------------------------------------------------------------

let auth: JWT | undefined;

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  auth ??= new JWT({
    email: env("GOOGLE_SERVICE_ACCOUNT_EMAIL"),
    key: env("GOOGLE_PRIVATE_KEY").replace(/^"|"$/g, "").replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/calendar"],
  });
  const { token } = await auth.getAccessToken();
  return fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

async function fail(action: string, response: Response): Promise<never> {
  throw new Error(`Google Calendar ${action} failed (${response.status}): ${await response.text()}`);
}

/** Times when the doctor's calendar is busy. */
export async function getBusyTimes(from: Date, to: Date): Promise<Interval[]> {
  const calendarId = env("GOOGLE_CALENDAR_ID");
  const response = await call("POST", "/freeBusy", {
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    timeZone: TIME_ZONE,
    items: [{ id: calendarId }],
  });
  if (!response.ok) return fail("free/busy check", response);
  const data = (await response.json()) as {
    calendars?: Record<
      string,
      { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }
    >;
  };
  const calendar = data.calendars?.[calendarId];
  // Google answers 200 even when the calendar is not shared with the service
  // account. Without this check every slot would look free.
  if (!calendar?.busy || calendar.errors?.length) {
    const reason = calendar?.errors?.[0]?.reason ?? "no data";
    throw new Error(`Cannot read calendar (${reason}). Is it shared with the service account?`);
  }
  return calendar.busy.map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

// --- Events -----------------------------------------------------------------

export type ConsultationEvent = {
  appointmentId: string;
  bookingCode: string; // DKP-1001
  caseNumber: string | null; // DKP-2026-0001
  visitType: VisitType;
  fullName: string;
  age: number | null;
  gender: "M" | "F" | null;
  phone: string;
  symptoms: string | null;
  hasReport: boolean;
  start: Date;
  end: Date;
};

function eventTimes(start: Date, end: Date) {
  return {
    start: { dateTime: start.toISOString(), timeZone: TIME_ZONE },
    end: { dateTime: end.toISOString(), timeZone: TIME_ZONE },
  };
}

/**
 * Creates the consultation event and returns its id. The id is derived from the
 * appointment, so a repeated call finds the existing event and cannot duplicate it.
 */
export async function createEvent(e: ConsultationEvent): Promise<string> {
  const id = e.appointmentId.replace(/-/g, "").toLowerCase();
  const response = await call("POST", `/calendars/${encodeURIComponent(env("GOOGLE_CALENDAR_ID"))}/events`, {
    id,
    summary: `[${e.visitType}] ${e.fullName} (${e.bookingCode}) - WhatsApp Call`,
    description: [
      `Booking ID: ${e.bookingCode}`,
      `Phone: +${e.phone}`,
      `WhatsApp: https://wa.me/${e.phone}`,
      `Age/Gender: ${e.age ?? "-"} / ${e.gender === "M" ? "Male" : e.gender === "F" ? "Female" : "-"}`,
      `Case #: ${e.caseNumber ?? "-"}`,
      `Symptoms: ${e.symptoms ?? "-"}`,
      `Report in WhatsApp: ${e.hasReport ? "Yes" : "No"}`,
    ].join("\n"),
    ...eventTimes(e.start, e.end),
  });
  if (!response.ok && response.status !== 409) return fail("event create", response);
  return id;
}

/** Moves an existing event after a reschedule. */
export async function moveEvent(eventId: string, start: Date, end: Date): Promise<void> {
  const response = await call(
    "PATCH",
    `/calendars/${encodeURIComponent(env("GOOGLE_CALENDAR_ID"))}/events/${encodeURIComponent(eventId)}`,
    eventTimes(start, end),
  );
  if (!response.ok) await fail("event update", response);
}

// --- Slots: two-step picker (date, then time) ------------------------------

export type ScheduleRules = {
  workingDays: number[]; // 0 = Sunday ... 6 = Saturday
  workStart: string; // "10:00" or "10:00:00", IST
  workEnd: string;
  slotMinutes: number;
};

/** How far ahead "View More Dates" can go. */
export const BOOKING_HORIZON_DAYS = 60;
/** Dates shown per page of the date picker (business rule 7). */
export const DATES_PER_PAGE = 3;
/** The patient needs the 15-minute payment window, plus a little, before the call. */
const MIN_NOTICE_MS = 30 * 60_000;
/** Busy times are fetched for this many days at a time. */
const FETCH_WINDOW_DAYS = 14;

function timeToMs(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours * 60 + minutes) * 60_000;
}

/**
 * Every slot on the IST day starting at `dayStart`, before busy times are removed.
 * Empty on a non-working day, and slots closer than 30 minutes to `now` are left out.
 */
export function slotsForDay(rules: ScheduleRules, dayStart: Date, now: Date): Interval[] {
  if (!rules.workingDays.includes(weekdayIST(dayStart))) return [];
  const slots: Interval[] = [];
  const slotMs = rules.slotMinutes * 60_000;
  const earliest = now.getTime() + MIN_NOTICE_MS;
  const dayEnd = dayStart.getTime() + timeToMs(rules.workEnd);
  for (let t = dayStart.getTime() + timeToMs(rules.workStart); t + slotMs <= dayEnd; t += slotMs) {
    if (t >= earliest) slots.push({ start: new Date(t), end: new Date(t + slotMs) });
  }
  return slots;
}

export function removeBusy(slots: Interval[], busy: Interval[]): Interval[] {
  return slots.filter((s) => !busy.some((b) => b.start < s.end && b.end > s.start));
}

/** True if `day` (midnight IST) is today or later and inside the booking horizon. */
function inHorizon(day: Date, now: Date): boolean {
  return day >= startOfDayIST(now) && day < startOfDayIST(now, BOOKING_HORIZON_DAYS);
}

export type AvailableDate = {
  key: string; // "2026-12-21": use as the list row id, then pass to getSlotsForDate
  label: string; // "Mon, 21 Dec"
  freeSlots: number;
};

/**
 * Step 1: the next dates that still have a free slot. For "View More Dates",
 * pass the key of the last date already shown as `after`.
 *
 * `booked` is every live appointment and unexpired payment hold from now on
 * (see getBookedIntervals in supabase.ts); Google Calendar busy times are
 * fetched here.
 */
export async function getAvailableDates(
  rules: ScheduleRules,
  booked: Interval[],
  options: { after?: string; count?: number; now?: Date } = {},
): Promise<{ dates: AvailableDate[]; hasMore: boolean }> {
  const { count = DATES_PER_PAGE, now = new Date() } = options;
  const afterDay = options.after ? fromDateKeyIST(options.after) : null;
  let day = afterDay && afterDay >= startOfDayIST(now) ? startOfDayIST(afterDay, 1) : startOfDayIST(now);

  const dates: AvailableDate[] = [];
  // Find one more than asked for, to know whether to offer "View More Dates".
  while (dates.length <= count && inHorizon(day, now)) {
    const windowDays: { day: Date; slots: Interval[] }[] = [];
    for (let i = 0; i < FETCH_WINDOW_DAYS && inHorizon(day, now); i++, day = startOfDayIST(day, 1)) {
      const slots = slotsForDay(rules, day, now);
      if (slots.length) windowDays.push({ day, slots });
    }
    if (!windowDays.length) continue;
    const busy = await getBusyTimes(
      windowDays[0].slots[0].start,
      windowDays[windowDays.length - 1].slots.at(-1)!.end,
    );
    for (const { day: d, slots } of windowDays) {
      const free = removeBusy(slots, [...busy, ...booked]);
      if (free.length) dates.push({ key: dateKeyIST(d), label: formatDateIST(d), freeSlots: free.length });
      if (dates.length > count) break;
    }
  }
  return { dates: dates.slice(0, count), hasMore: dates.length > count };
}

/**
 * Step 2: the free slots on one date ("2026-12-21"). Empty if the date is not
 * a real date, has passed, is beyond the horizon, is not a working day, or is full.
 * Call it again just before holding a slot: another patient may have taken it.
 */
export async function getSlotsForDate(
  rules: ScheduleRules,
  dateKey: string,
  booked: Interval[],
  now = new Date(),
): Promise<Interval[]> {
  const day = fromDateKeyIST(dateKey);
  if (!day || !inHorizon(day, now)) return [];
  const slots = slotsForDay(rules, day, now);
  if (!slots.length) return [];
  const busy = await getBusyTimes(slots[0].start, slots[slots.length - 1].end);
  return removeBusy(slots, [...busy, ...booked]);
}
