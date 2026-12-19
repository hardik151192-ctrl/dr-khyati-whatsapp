import "server-only";
import type { Appointment, ConfirmPaymentResult, Patient } from "../database.types";
import { db } from "../supabase";

// The payment webhook and the cron reach the database only through this file.
export { getBotSettings, logEvent } from "../supabase";

function check(error: { message: string } | null, action: string): void {
  if (error) throw new Error(`Could not ${action}: ${error.message}`);
}

/**
 * Calls confirm_payment(): in one transaction it opens or reuses the case,
 * records the payment, confirms the slot, sets the patient BOOKED with
 * nudge_count 0 and logs PAYMENT_CONFIRMED. Safe to call again for the same payment.
 */
export async function confirmPayment(appointmentId: string, paymentId: string): Promise<ConfirmPaymentResult> {
  const { data, error } = await db().rpc("confirm_payment", {
    p_appointment_id: appointmentId,
    p_payment_id: paymentId,
  });
  check(error, "confirm payment");
  return data!;
}

export type BookingDetails = { appointment: Appointment; patient: Patient; caseNumber: string | null };

export async function getBookingDetails(appointmentId: string): Promise<BookingDetails | null> {
  const appt = await db().from("appointments").select("*").eq("id", appointmentId).maybeSingle();
  check(appt.error, "load appointment");
  if (!appt.data) return null;
  const patient = await db().from("patients").select("*").eq("id", appt.data.patient_id).single();
  check(patient.error, "load patient");
  let caseNumber: string | null = null;
  if (appt.data.case_id) {
    const found = await db().from("cases").select("case_number").eq("id", appt.data.case_id).single();
    check(found.error, "load case");
    caseNumber = found.data!.case_number;
  }
  return { appointment: appt.data, patient: patient.data!, caseNumber };
}

export async function setCalendarEventId(appointmentId: string, eventId: string): Promise<void> {
  const { error } = await db().from("appointments").update({ calendar_event_id: eventId }).eq("id", appointmentId);
  check(error, "save calendar event id");
}

/** Calls expire_stale_holds(), which also logs SLOT_HOLD_EXPIRED and marks leads DROPPED_OFF. */
export async function expireStaleHolds(): Promise<number> {
  const { data, error } = await db().rpc("expire_stale_holds", {});
  check(error, "expire holds");
  return data ?? 0;
}

export type DueReminder = {
  appointment_id: string;
  patient_id: string;
  phone: string;
  full_name: string | null;
  booking_code: string;
  slot_start: string;
};

/** Appointments due their 2–5 minute reminder, already marked as sent. */
export async function claimDueReminders(limit = 50): Promise<DueReminder[]> {
  const { data, error } = await db().rpc("claim_due_reminders", { p_limit: limit });
  check(error, "claim reminders");
  return data ?? [];
}

/** Undo a claim after a failed send, so the next run (or Retry Reminder) can try again. */
export async function releaseReminder(appointmentId: string): Promise<void> {
  const { error } = await db().from("appointments").update({ reminder_5m_sent: false }).eq("id", appointmentId);
  check(error, "release reminder");
}

export type DueNudge = { patient_id: string; phone: string; full_name: string | null; nudge_number: number };

/** Leads due nudge 1 or 2, already counted. */
export async function claimDueNudges(limit = 50): Promise<DueNudge[]> {
  const { data, error } = await db().rpc("claim_due_nudges", { p_limit: limit });
  check(error, "claim nudges");
  return data ?? [];
}
