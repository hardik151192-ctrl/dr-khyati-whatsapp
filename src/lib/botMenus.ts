import type { AvailableDate, Interval } from "./googleCalendar";
import { formatTimeIST } from "./time";
import type { ListRow, ReplyButton } from "./whatsapp";

/**
 * Buttons the bot sends, with the ids the webhook sees when they are tapped.
 * Titles are checked against WhatsApp's 20-character limit in the tests.
 * Type-only imports keep this file free of server code.
 */
export const BUTTONS = {
  book: { id: "BTN_BOOK", title: "Book Appointment" },
  view: { id: "BTN_VIEW", title: "View My Appointment" },
  // Also the payload of the Reschedule quick-reply button on templates.
  reschedule: { id: "BTN_RESCHEDULE", title: "Reschedule" },
  confirmFollowUp: { id: "BTN_CONFIRM_FOLLOWUP", title: "Yes, Book Follow-Up" },
  notNow: { id: "BTN_NOT_NOW", title: "Not Now" },
  male: { id: "BTN_GENDER_M", title: "Male" },
  female: { id: "BTN_GENDER_F", title: "Female" },
  skipReport: { id: "BTN_SKIP_REPORT", title: "Skip Report" },
  confirmPay: { id: "BTN_CONFIRM_PAY", title: "Confirm & Pay" },
  editDetails: { id: "BTN_EDIT_DETAILS", title: "Edit Details" },
  // Same ids as above, different wording, for the health nudge and late payments.
  bookNow: { id: "BTN_BOOK", title: "Book Now" },
  maybeLater: { id: "BTN_NOT_NOW", title: "Maybe Later" },
  pickNewSlot: { id: "BTN_RESCHEDULE", title: "Pick New Slot" },
} as const satisfies Record<string, ReplyButton>;

/** Business rule 5: the three-button welcome menu. */
export const WELCOME_MENU: ReplyButton[] = [BUTTONS.book, BUTTONS.view, BUTTONS.reschedule];

/** Business rule 8: under the review card. */
export const REVIEW_BUTTONS: ReplyButton[] = [BUTTONS.confirmPay, BUTTONS.editDetails];

export const DATE_PREFIX = "DATE:"; // DATE:2026-12-21
export const SLOT_PREFIX = "SLOT:"; // SLOT:2026-12-21T04:30:00.000Z
export const MORE_DATES_ID = "MORE_DATES";
export const MORE_TIMES_PREFIX = "MORE_TIMES:"; // MORE_TIMES:2026-12-21:1 (next page)

/** Step 1 rows: up to 3 dates, then "View More Dates" when there are more. */
export function dateRows(dates: AvailableDate[], hasMore: boolean): ListRow[] {
  const rows: ListRow[] = dates.map((d) => ({
    id: DATE_PREFIX + d.key,
    title: d.label,
    description: `${d.freeSlots} slot${d.freeSlots === 1 ? "" : "s"} free (IST)`,
  }));
  if (hasMore) rows.push({ id: MORE_DATES_ID, title: "View More Dates" });
  return rows;
}

export const TIMES_PER_PAGE = 9; // WhatsApp lists hold 10 rows; one is kept for "More times"

/**
 * Step 2 rows for one date. A working day has more slots than a WhatsApp list
 * can hold, so they come 9 at a time with a "More times" row. The row id holds
 * the exact slot start (ISO, UTC), so the date and time can never mismatch.
 */
export function timeRows(dateKey: string, slots: Interval[], page = 0): ListRow[] {
  const start = page * TIMES_PER_PAGE;
  const rows: ListRow[] = slots.slice(start, start + TIMES_PER_PAGE).map((s) => ({
    id: SLOT_PREFIX + s.start.toISOString(),
    title: `${formatTimeIST(s.start)} IST`,
  }));
  if (slots.length > start + TIMES_PER_PAGE) {
    rows.push({ id: `${MORE_TIMES_PREFIX}${dateKey}:${page + 1}`, title: "More times" });
  }
  return rows;
}
