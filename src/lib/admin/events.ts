import { formatSlotIST } from "../time";

/** Turns audit_logs rows into sentences for the patient timeline and the log table. */

export type Tone = "default" | "success" | "warning" | "error";
export type EventView = { title: string; detail?: string; tone: Tone };

type Payload = Record<string, unknown> | null | undefined;

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "number" ? v : undefined);
const slot = (v: unknown) => (str(v) ? formatSlotIST(new Date(v as string)) : undefined);
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ") || undefined;
const rupees = (v: unknown) => (num(v) !== undefined ? `₹${num(v)}` : undefined);

export const isErrorEvent = (type: string) =>
  type.endsWith("_ERROR") || type.endsWith("_FAILED") || type === "PAYMENT_AMOUNT_MISMATCH";

const VIEWS: Record<string, (p: Payload) => EventView> = {
  LEAD_CAPTURED: (p) => ({ title: "Lead captured", detail: str(p?.profile_name) && `WhatsApp name: ${p!.profile_name}`, tone: "default" }),
  LEAD_DROPPED_OFF: () => ({ title: "Tapped “Not now”", tone: "warning" }),
  REPORT_RECEIVED: (p) => ({ title: "Report sent in WhatsApp", detail: str(p?.booking_code), tone: "default" }),
  PAYMENT_LINK_SENT: (p) => ({
    title: "Payment link sent",
    detail: join(rupees(p?.amount_inr), str(p?.booking_code), slot(p?.slot_start)),
    tone: "default",
  }),
  PAYMENT_CONFIRMED: (p) => ({
    title: `Paid ${rupees(p?.amount_inr) ?? ""}`.trim(),
    detail: str(p?.booking_code),
    tone: "success",
  }),
  PAYMENT_NEEDS_NEW_SLOT: (p) => ({
    title: `Paid ${rupees(p?.amount_inr) ?? ""} after the slot was taken`.replace("  ", " "),
    detail: join(str(p?.booking_code), "asked to pick a new slot"),
    tone: "warning",
  }),
  PAYMENT_ALREADY_PROCESSED: (p) => ({ title: "Duplicate payment notice ignored", detail: str(p?.booking_code), tone: "default" }),
  SLOT_HOLD_EXPIRED: (p) => ({
    title: "Payment window expired, slot released",
    detail: join(str(p?.booking_code), slot(p?.slot_start)),
    tone: "warning",
  }),
  APPOINTMENT_RESCHEDULED: (p) => ({
    title: num(p?.reschedule_count) !== undefined ? `Rescheduled ${p!.reschedule_count}/2` : "Rescheduled",
    detail: join(str(p?.booking_code), slot(p?.to) && `to ${slot(p?.to)}`),
    tone: "default",
  }),
  APPOINTMENT_SLOT_ASSIGNED: (p) => ({
    title: "New slot chosen after late payment",
    detail: join(str(p?.booking_code), slot(p?.to)),
    tone: "success",
  }),
  RESCHEDULE_BLOCKED: (p) => ({
    title: "Reschedule blocked",
    detail: p?.reason === "TOO_LATE" ? "Less than 2 hours before the call" : "Already rescheduled twice",
    tone: "warning",
  }),
  REMINDER_5M_SENT: (p) => ({ title: "5-min reminder sent", detail: str(p?.booking_code), tone: "default" }),
  MANUAL_REMINDER_RETRIED: (p) => ({ title: "Reminder re-sent from dashboard", detail: str(p?.booking_code), tone: "default" }),
  HEALTH_NUDGE_1_SENT: () => ({ title: "Health nudge 1/2 sent", tone: "default" }),
  HEALTH_NUDGE_2_SENT: () => ({ title: "Health nudge 2/2 sent", tone: "default" }),
  APPOINTMENT_COMPLETED: (p) => ({ title: "Call completed", detail: str(p?.booking_code), tone: "success" }),
  DOCTOR_NOTES_UPDATED: (p) => ({
    title: "Notes updated",
    detail: str(p?.follow_up_date) ? `Follow-up: ${p!.follow_up_date}` : undefined,
    tone: "default",
  }),
  BOT_PAUSED: () => ({ title: "Bot paused", tone: "warning" }),
  BOT_RESUMED: () => ({ title: "Bot resumed", tone: "success" }),
  PATIENT_OPTED_OUT: () => ({ title: "Replied STOP: bot messages off", tone: "warning" }),
  PATIENT_OPTED_IN: () => ({ title: "Replied START: bot messages on", tone: "default" }),
  SETTINGS_UPDATED: () => ({ title: "Clinic settings updated", tone: "default" }),
  BOOKING_FEES_UPDATED: (p) => {
    const before = (p?.before ?? {}) as Record<string, unknown>;
    const after = (p?.after ?? {}) as Record<string, unknown>;
    const part = (label: string, key: string) =>
      before[key] === after[key] ? `${label} ₹${after[key]}` : `${label} ₹${before[key]} → ₹${after[key]}`;
    return {
      title: "Booking fees changed",
      detail: `${part("New case", "new_case_fee_inr")} · ${part("Follow-up", "followup_fee_inr")}`,
      tone: "default",
    };
  },
  CALENDAR_UPDATE_SKIPPED: () => ({ title: "Calendar not updated (no event)", tone: "warning" }),
};

/** "PAYMENT_LINK_FAILED" -> "Payment link failed" */
const humanize = (type: string) => type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");

export function describeEvent(type: string, payload: unknown): EventView {
  const p = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  const known = VIEWS[type];
  if (known) return known(p);
  if (isErrorEvent(type)) {
    return { title: humanize(type), detail: join(str(p?.stage), str(p?.reason), str(p?.error)), tone: "error" };
  }
  return { title: humanize(type), tone: "default" };
}

/** Event types offered in the Settings log filter. */
export const EVENT_TYPES = [
  ...Object.keys(VIEWS),
  "BOT_ERROR",
  "POST_PAYMENT_ERROR",
  "CRON_ERROR",
  "WEBHOOK_ERROR",
  "PAYMENT_LINK_FAILED",
  "REMINDER_5M_FAILED",
  "TEMPLATE_SEND_FAILED",
  "CALENDAR_UPDATE_FAILED",
  "HEALTH_NUDGE_1_FAILED",
  "HEALTH_NUDGE_2_FAILED",
  "PAYMENT_AMOUNT_MISMATCH",
].sort();
