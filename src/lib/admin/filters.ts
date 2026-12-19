import type { AppointmentStatus } from "../database.types";
import { dateKeyIST } from "../time";
import type { AppointmentRow, LeadRow } from "./types";

/** The dashboard's list filters. Pure functions, so the browser and the tests agree. */

// --- Appointments -------------------------------------------------------------

export type AppointmentRange = "today" | "upcoming" | "all";

const digits = (s: string) => s.replace(/\D/g, "");

export function filterAppointments(
  rows: AppointmentRow[],
  f: { range: AppointmentRange; status: AppointmentStatus | ""; query: string },
  now: Date,
): AppointmentRow[] {
  const today = dateKeyIST(now);
  const q = f.query.trim().toLowerCase();
  const qDigits = digits(q);

  const result = rows.filter((a) => {
    if (f.status ? a.status !== f.status : a.status === "EXPIRED" && !a.paid) return false; // lapsed unpaid holds are noise
    if (f.range === "today" && dateKeyIST(new Date(a.slot_start)) !== today) return false;
    if (f.range === "upcoming" && new Date(a.slot_end) <= now) return false;
    if (!q) return true;
    return (
      (a.patient.full_name ?? "").toLowerCase().includes(q) ||
      a.booking_code.toLowerCase().includes(q) ||
      (qDigits.length >= 3 && a.patient.phone.includes(qDigits))
    );
  });
  const sign = f.range === "all" ? -1 : 1; // "All": newest first
  return result.sort((x, y) => sign * x.slot_start.localeCompare(y.slot_start));
}

// --- Leads --------------------------------------------------------------------

export type LeadFilter = "today" | "followup_today" | "overdue" | "all";
export type PipelineStage = "new" | "nudged" | "followup";

export const isUnbooked = (l: LeadRow) => l.lead_status === "NEW_LEAD" || l.lead_status === "DROPPED_OFF";

/** Unbooked after both nudges, or the doctor's follow-up date has passed. */
export const isOverdue = (l: LeadRow, today: string) =>
  (isUnbooked(l) && l.nudge_count >= 2) || (!!l.follow_up_date && l.follow_up_date < today);

export function filterLeads(rows: LeadRow[], filter: LeadFilter, now: Date): LeadRow[] {
  const today = dateKeyIST(now);
  const onToday = (ts: string | null) => !!ts && dateKeyIST(new Date(ts)) === today;
  return rows.filter((l) => {
    switch (filter) {
      case "today":
        return isUnbooked(l) && (onToday(l.created_at) || onToday(l.last_message_at));
      case "followup_today":
        return l.follow_up_date === today;
      case "overdue":
        return isOverdue(l, today);
      case "all":
        return isUnbooked(l);
    }
  });
}

/** Pipeline columns: New Lead → Nudge 1–2 Sent → Overdue / Manual Follow-up. */
export function pipelineStage(l: LeadRow, now: Date): PipelineStage {
  if (isOverdue(l, dateKeyIST(now)) || l.follow_up_date) return "followup";
  if (l.nudge_count >= 1) return "nudged";
  return "new";
}
