import "server-only";
import {
  DATE_PREFIX,
  dateRows,
  MORE_DATES_ID,
  MORE_TIMES_PREFIX,
  SLOT_PREFIX,
  TIMES_PER_PAGE,
  timeRows,
} from "../botMenus";
import type { BotSettings } from "../database.types";
import { getAvailableDates, getSlotsForDate, type ScheduleRules } from "../googleCalendar";
import { dateKeyIST, formatDateIST, fromDateKeyIST } from "../time";
import { sendList, sendText } from "../whatsapp";
import { MSG } from "./messages";
import { completeReschedule } from "./reschedule";
import { showReview } from "./review";
import * as store from "./store";
import type { Context, TempData } from "./types";

/** BOOK: a new booking (PICK_DATE / PICK_TIME). RESCHEDULE: moving a paid one. */
export type PickerMode = "BOOK" | "RESCHEDULE";

const steps = {
  BOOK: { date: "PICK_DATE", time: "PICK_TIME" },
  RESCHEDULE: { date: "RESCHEDULE_PICK_DATE", time: "RESCHEDULE_PICK_TIME" },
} as const;

export function rulesOf(settings: BotSettings): ScheduleRules {
  return {
    workingDays: settings.working_days,
    workStart: settings.work_start,
    workEnd: settings.work_end,
    slotMinutes: settings.slot_duration_mins,
  };
}

/** Taken times. When booking, the patient's own unpaid hold does not count: a new hold replaces it. */
export function bookedFor(ctx: Context, mode: PickerMode) {
  return store.getBookedIntervals(ctx.now, mode === "BOOK" ? ctx.patient.id : undefined);
}

/**
 * Step 1: three dates with a free slot, plus "View More Dates". `more` shows
 * the three after the last date shown (date_offset += 3).
 */
export async function showDates(
  ctx: Context,
  data: TempData,
  mode: PickerMode,
  options: { more?: boolean; intro?: string } = {},
): Promise<void> {
  const booked = await bookedFor(ctx, mode);
  const after = options.more ? data.date_cursor : undefined;
  const { dates, hasMore } = await getAvailableDates(rulesOf(ctx.settings), booked, { after, now: ctx.now });

  if (!dates.length) {
    if (options.more) {
      await sendText(ctx.phone, MSG.noMoreDates);
      return showDates(ctx, data, mode, { intro: options.intro });
    }
    await store.clearSession(ctx.phone);
    await sendText(ctx.phone, MSG.noDates(ctx.settings));
    return;
  }

  const next: TempData = {
    ...data,
    date_offset: options.more ? (data.date_offset ?? 0) + dates.length : 0,
    date_cursor: dates[dates.length - 1].key,
  };
  await store.saveSession(ctx.phone, steps[mode].date, next);
  await sendList(ctx.phone, options.intro ?? MSG.pickDate, "Choose Date", [
    { title: "Available dates (IST)", rows: dateRows(dates, hasMore) },
  ]);
}

/** Step 2: the open times on one date, 9 per page. */
export async function showTimes(
  ctx: Context,
  data: TempData,
  mode: PickerMode,
  dateKey: string,
  page = 0,
): Promise<void> {
  const booked = await bookedFor(ctx, mode);
  const slots = await getSlotsForDate(rulesOf(ctx.settings), dateKey, booked, ctx.now);
  if (!slots.length) {
    await sendText(ctx.phone, MSG.dateFull);
    return showDates(ctx, data, mode);
  }
  const safePage = page * TIMES_PER_PAGE < slots.length ? page : 0;
  const label = formatDateIST(fromDateKeyIST(dateKey)!);
  await store.saveSession(ctx.phone, steps[mode].time, { ...data, date_key: dateKey });
  await sendList(ctx.phone, MSG.pickTime(label), "Choose Time", [
    { title: label, rows: timeRows(dateKey, slots, safePage) },
  ]);
}

/**
 * A time was tapped. The row id carries the exact slot start, so the slot is
 * checked again against the calendar and the database before it is used.
 */
async function pickSlot(ctx: Context, data: TempData, mode: PickerMode, iso: string): Promise<void> {
  const start = new Date(iso);
  if (Number.isNaN(start.getTime())) return showDates(ctx, data, mode);
  const dateKey = dateKeyIST(start);
  const booked = await bookedFor(ctx, mode);
  const slot = (await getSlotsForDate(rulesOf(ctx.settings), dateKey, booked, ctx.now)).find(
    (s) => s.start.getTime() === start.getTime(),
  );
  if (!slot) {
    await sendText(ctx.phone, MSG.slotTaken);
    return showTimes(ctx, data, mode, dateKey);
  }

  if (mode === "RESCHEDULE") return completeReschedule(ctx, { ...data, date_key: dateKey }, slot);

  const fee =
    data.visit_type === "FOLLOW_UP" ? ctx.settings.followup_fee_inr : ctx.settings.new_case_fee_inr;
  const next: TempData = {
    ...data,
    date_key: dateKey,
    slot_start: slot.start.toISOString(),
    slot_end: slot.end.toISOString(),
    amount_inr: fee,
  };
  await store.saveSession(ctx.phone, "REVIEW_BOOKING", next);
  await showReview(ctx, next);
}

/** True for any row id the picker understands. */
export const isPickerReply = (id: string | null) =>
  !!id &&
  (id === MORE_DATES_ID ||
    id.startsWith(DATE_PREFIX) ||
    id.startsWith(SLOT_PREFIX) ||
    id.startsWith(MORE_TIMES_PREFIX));

/** Handles a reply while the patient is picking a date or time. */
export async function handlePicker(ctx: Context, mode: PickerMode): Promise<void> {
  const data = ctx.session!.data;
  const id = ctx.msg.replyId ?? "";

  if (id === MORE_DATES_ID) return showDates(ctx, data, mode, { more: true });
  if (id.startsWith(DATE_PREFIX)) return showTimes(ctx, data, mode, id.slice(DATE_PREFIX.length));
  if (id.startsWith(MORE_TIMES_PREFIX)) {
    const rest = id.slice(MORE_TIMES_PREFIX.length); // 2026-12-21:1
    const split = rest.lastIndexOf(":");
    return showTimes(ctx, data, mode, rest.slice(0, split), Number(rest.slice(split + 1)) || 0);
  }
  if (id.startsWith(SLOT_PREFIX)) return pickSlot(ctx, data, mode, id.slice(SLOT_PREFIX.length));

  // Typed text or an unrelated tap: show the current list again.
  await sendText(ctx.phone, MSG.chooseFromList);
  if (ctx.session!.step === steps[mode].time && data.date_key) {
    return showTimes(ctx, data, mode, data.date_key);
  }
  return showDates(ctx, data, mode);
}
