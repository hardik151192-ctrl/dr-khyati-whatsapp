import { expect, test } from "vitest";
import { describeEvent, isErrorEvent } from "@/lib/admin/events";
import { filterAppointments, filterLeads, pipelineStage } from "@/lib/admin/filters";
import type { AppointmentRow, LeadRow } from "@/lib/admin/types";
import { parseFees, parseNotes, parseSettings } from "@/lib/admin/validate";
import { formatSlotIST } from "@/lib/time";

// Saturday 19 Dec 2026, 10:05 AM IST
const NOW = new Date("2026-12-19T04:35:00Z");

const appt = (over: Partial<AppointmentRow>): AppointmentRow => ({
  id: over.booking_code ?? "a",
  booking_code: "DKP-1001",
  status: "CONFIRMED",
  visit_type: "NEW_CASE",
  slot_start: "2026-12-19T05:00:00.000Z",
  slot_end: "2026-12-19T05:15:00.000Z",
  symptoms: null,
  has_report: false,
  reschedule_count: 0,
  amount_inr: 500,
  paid: true,
  reminder_5m_sent: false,
  case_number: null,
  patient: { id: "p1", full_name: "Asha Patel", phone: "919800000001", age: 34, gender: "F" },
  ...over,
});

const lead = (over: Partial<LeadRow>): LeadRow => ({
  id: "l",
  full_name: null,
  phone: "919800000009",
  lead_status: "NEW_LEAD",
  nudge_count: 0,
  follow_up_date: null,
  last_message_at: "2026-12-19T03:00:00.000Z",
  last_nudge_at: null,
  created_at: "2026-12-19T03:00:00.000Z",
  ...over,
});

test("IST slot label for cards", () => {
  expect(formatSlotIST(new Date("2026-12-21T05:00:00Z"))).toBe("21 Dec • 10:30 AM IST");
});

test("appointments: today / upcoming / all, status, unpaid expired hidden, search", () => {
  const rows = [
    appt({ booking_code: "DKP-1001" }), // today 10:30
    appt({ booking_code: "DKP-1002", slot_start: "2026-12-21T05:00:00Z", slot_end: "2026-12-21T05:15:00Z" }),
    appt({ booking_code: "DKP-1003", slot_start: "2026-12-18T05:00:00Z", slot_end: "2026-12-18T05:15:00Z", status: "COMPLETED" }),
    appt({ booking_code: "DKP-1004", status: "EXPIRED", paid: false }),
    appt({ booking_code: "DKP-1005", status: "EXPIRED", paid: true, slot_start: "2026-12-19T04:00:00Z", slot_end: "2026-12-19T04:15:00Z" }),
    appt({ booking_code: "DKP-1006", slot_start: "2026-12-19T18:00:00Z", slot_end: "2026-12-19T18:15:00Z", patient: { id: "p2", full_name: "Ravi Shah", phone: "919811112222", age: 50, gender: "M" } }), // 11:30 PM IST today
  ];
  const codes = (range: "today" | "upcoming" | "all", status: AppointmentRow["status"] | "" = "", query = "") =>
    filterAppointments(rows, { range, status, query }, NOW).map((a) => a.booking_code);

  expect(codes("today")).toEqual(["DKP-1005", "DKP-1001", "DKP-1006"]); // paid-but-unslotted stays visible
  expect(codes("upcoming")).toEqual(["DKP-1001", "DKP-1006", "DKP-1002"]);
  expect(codes("all")).toEqual(["DKP-1002", "DKP-1006", "DKP-1001", "DKP-1005", "DKP-1003"]); // newest first
  expect(codes("all", "EXPIRED")).toEqual(["DKP-1004", "DKP-1005"]);
  expect(codes("all", "", "ravi")).toEqual(["DKP-1006"]);
  expect(codes("all", "", "dkp-1003")).toEqual(["DKP-1003"]);
  expect(codes("all", "", "98111 12222")).toEqual(["DKP-1006"]);
});

test("leads: today, today's follow-up, overdue, all", () => {
  const rows = [
    lead({ id: "today" }),
    lead({ id: "old", created_at: "2026-12-10T03:00:00Z", last_message_at: "2026-12-10T03:00:00Z" }),
    lead({ id: "nudged2", lead_status: "DROPPED_OFF", nudge_count: 2, created_at: "2026-12-15T03:00:00Z", last_message_at: "2026-12-15T03:00:00Z" }),
    lead({ id: "fu-today", lead_status: "BOOKED", follow_up_date: "2026-12-19", created_at: "2026-11-01T00:00:00Z", last_message_at: "2026-11-01T00:00:00Z" }),
    lead({ id: "fu-past", lead_status: "RETURNING", follow_up_date: "2026-12-18", created_at: "2026-11-01T00:00:00Z", last_message_at: "2026-11-01T00:00:00Z" }),
  ];
  const ids = (f: Parameters<typeof filterLeads>[1]) => filterLeads(rows, f, NOW).map((l) => l.id);
  expect(ids("today")).toEqual(["today"]);
  expect(ids("followup_today")).toEqual(["fu-today"]);
  expect(ids("overdue")).toEqual(["nudged2", "fu-past"]);
  expect(ids("all")).toEqual(["today", "old", "nudged2"]);

  expect(rows.map((l) => pipelineStage(l, NOW))).toEqual(["new", "new", "followup", "followup", "followup"]);
  expect(pipelineStage(lead({ nudge_count: 1 }), NOW)).toBe("nudged");
});

test("timeline sentences for the events in the spec", () => {
  expect(describeEvent("LEAD_CAPTURED", { profile_name: "Asha" })).toMatchObject({ title: "Lead captured" });
  expect(describeEvent("PAYMENT_LINK_SENT", { amount_inr: 500, booking_code: "DKP-1001", slot_start: "2026-12-21T05:00:00Z" })).toEqual({
    title: "Payment link sent",
    detail: "₹500 · DKP-1001 · 21 Dec • 10:30 AM IST",
    tone: "default",
  });
  expect(describeEvent("PAYMENT_CONFIRMED", { amount_inr: 500, booking_code: "DKP-1001" })).toMatchObject({ title: "Paid ₹500", tone: "success" });
  expect(describeEvent("APPOINTMENT_RESCHEDULED", { reschedule_count: 1 }).title).toBe("Rescheduled 1/2");
  expect(describeEvent("REMINDER_5M_SENT", {}).title).toBe("5-min reminder sent");
  expect(describeEvent("APPOINTMENT_COMPLETED", {}).title).toBe("Call completed");
  expect(describeEvent("POST_PAYMENT_ERROR", { stage: "calendar", error: "503" })).toEqual({
    title: "Post payment error",
    detail: "calendar · 503",
    tone: "error",
  });
  expect(describeEvent("SOMETHING_NEW", null)).toEqual({ title: "Something new", tone: "default" });
  expect(["BOT_ERROR", "REMINDER_5M_FAILED", "PAYMENT_AMOUNT_MISMATCH"].every(isErrorEvent)).toBe(true);
  expect(isErrorEvent("PAYMENT_CONFIRMED")).toBe(false);
});

test("settings and notes validation", () => {
  const good = { slot_duration_mins: "20", clinic_contact_number: "+91 98765 43210" };
  expect(parseSettings(good)).toEqual({
    ok: true,
    value: { slot_duration_mins: 20, clinic_contact_number: "+91 98765 43210" },
  });
  expect(parseSettings({ ...good, slot_duration_mins: "200" })).toMatchObject({ ok: false, error: /Slot duration/ });
  expect(parseSettings({ ...good, clinic_contact_number: "call me" })).toMatchObject({ ok: false });

  expect(parseNotes("  BP check  ", "2027-01-15")).toEqual({ ok: true, value: { doctor_notes: "BP check", follow_up_date: "2027-01-15" } });
  expect(parseNotes("", "")).toEqual({ ok: true, value: { doctor_notes: null, follow_up_date: null } });
  expect(parseNotes("x", "2027-02-30")).toMatchObject({ ok: false });
  expect(parseNotes("x".repeat(5001), "")).toMatchObject({ ok: false });
});

test("booking fee validation", () => {
  const current = { new_case_fee_inr: 500, followup_fee_inr: 300 };
  expect(parseFees({ new_case_fee_inr: "600", followup_fee_inr: "350" })).toEqual({
    ok: true,
    value: { new_case_fee_inr: 600, followup_fee_inr: 350 },
  });
  // API: one fee at a time keeps the other.
  expect(parseFees({ followup_fee_inr: 400 }, current)).toEqual({ ok: true, value: { new_case_fee_inr: 500, followup_fee_inr: 400 } });
  // The dashboard form must send both.
  expect(parseFees({ followup_fee_inr: "400" })).toMatchObject({ ok: false, error: /New case fee/ });
  expect(parseFees({}, current)).toMatchObject({ ok: false });
  expect(parseFees({ new_case_fee_inr: "4.5" }, current)).toMatchObject({ ok: false, error: /New case fee/ });
  expect(parseFees({ new_case_fee_inr: 0 }, current)).toMatchObject({ ok: false });
  expect(parseFees({ followup_fee_inr: "-50" }, current)).toMatchObject({ ok: false });
  expect(parseFees({ followup_fee_inr: 100001 }, current)).toMatchObject({ ok: false });
  expect(parseFees({ followup_fee_inr: "abc" }, current)).toMatchObject({ ok: false });
});

test("fee change log reads old -> new", () => {
  const view = describeEvent("BOOKING_FEES_UPDATED", {
    before: { new_case_fee_inr: 500, followup_fee_inr: 300 },
    after: { new_case_fee_inr: 600, followup_fee_inr: 300 },
  });
  expect(view.title).toBe("Booking fees changed");
  expect(view.detail).toBe("New case ₹500 → ₹600 · Follow-up ₹300");
});
