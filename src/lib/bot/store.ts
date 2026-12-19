import "server-only";
import type { Json, Patient, RescheduleResult, VisitType } from "../database.types";
import { db } from "../supabase";
import type { Session, Step, TempData } from "./types";

// The bot reads and writes the database only through this file.
export {
  captureLead,
  getActiveCaseId,
  getBookedIntervals,
  getBotSettings,
  getCurrentAppointment,
  logEvent,
} from "../supabase";

/** A session untouched this long is forgotten and the patient sees the welcome menu. */
export const SESSION_TTL_MS = 24 * 60 * 60_000;

function check(error: { message: string } | null, action: string): void {
  if (error) throw new Error(`Could not ${action}: ${error.message}`);
}

// --- Sessions ---------------------------------------------------------------

export async function getSession(phone: string, now = new Date()): Promise<Session | null> {
  const { data, error } = await db().from("bot_sessions").select("*").eq("phone", phone).maybeSingle();
  check(error, "load session");
  if (!data?.current_step) return null;
  if (now.getTime() - new Date(data.updated_at).getTime() > SESSION_TTL_MS) return null;
  return { step: data.current_step as Step, data: (data.temp_data ?? {}) as TempData, updatedAt: data.updated_at };
}

export async function saveSession(phone: string, step: Step, data: TempData): Promise<void> {
  const { error } = await db()
    .from("bot_sessions")
    .upsert({ phone, current_step: step, temp_data: data as Json, updated_at: new Date().toISOString() });
  check(error, "save session");
}

export async function clearSession(phone: string): Promise<void> {
  const { error } = await db().from("bot_sessions").delete().eq("phone", phone);
  check(error, "clear session");
}

/**
 * Moves the session from `from` to PROCESSING, only if it is still at `from`.
 * False means another delivery (a double tap) got there first: do nothing.
 */
export async function claimStep(phone: string, from: Step): Promise<boolean> {
  const { data, error } = await db()
    .from("bot_sessions")
    .update({ current_step: "PROCESSING", updated_at: new Date().toISOString() })
    .eq("phone", phone)
    .eq("current_step", from)
    .select("phone");
  check(error, "claim session");
  return data?.length === 1;
}

// --- Patients ---------------------------------------------------------------

export async function getPatient(id: string): Promise<Patient> {
  const { data, error } = await db().from("patients").select("*").eq("id", id).single();
  check(error, "load patient");
  return data!;
}

export async function updatePatient(
  id: string,
  fields: Partial<Pick<Patient, "full_name" | "age" | "gender" | "lead_status" | "bot_muted">>,
): Promise<void> {
  const { error } = await db().from("patients").update(fields).eq("id", id);
  check(error, "update patient");
}

// --- Appointments -----------------------------------------------------------

/** Calls hold_slot(): the new appointment's id and booking code, or null if the slot is taken. */
export async function holdSlot(input: {
  patientId: string;
  caseId: string | null;
  visitType: VisitType;
  start: string;
  end: string;
  symptoms: string;
  hasReport: boolean;
  amountInr: number;
}): Promise<{ id: string; bookingCode: string } | null> {
  const { data: id, error } = await db().rpc("hold_slot", {
    p_patient_id: input.patientId,
    p_case_id: input.caseId,
    p_visit_type: input.visitType,
    p_slot_start: input.start,
    p_slot_end: input.end,
    p_symptoms: input.symptoms,
    p_has_report: input.hasReport,
    p_amount_inr: input.amountInr,
  });
  check(error, "hold slot");
  if (!id) return null;
  const found = await db().from("appointments").select("booking_code").eq("id", id).single();
  check(found.error, "load booking code");
  return { id, bookingCode: found.data!.booking_code };
}

/** Payment links of the patient's unpaid holds, to cancel once a newer hold replaces them. */
export async function getPendingLinkIds(patientId: string): Promise<string[]> {
  const { data, error } = await db()
    .from("appointments")
    .select("razorpay_link_id")
    .eq("patient_id", patientId)
    .eq("status", "PENDING_PAYMENT")
    .not("razorpay_link_id", "is", null);
  check(error, "load pending links");
  return (data ?? []).map((a) => a.razorpay_link_id!);
}

export async function setPaymentLink(appointmentId: string, linkId: string): Promise<void> {
  const { error } = await db().from("appointments").update({ razorpay_link_id: linkId }).eq("id", appointmentId);
  check(error, "save payment link");
}

/** Releases a hold at once, e.g. when the payment link could not be created. */
export async function expireHold(appointmentId: string): Promise<void> {
  const { error } = await db()
    .from("appointments")
    .update({ status: "EXPIRED" })
    .eq("id", appointmentId)
    .eq("status", "PENDING_PAYMENT");
  check(error, "release hold");
}

export async function getAppointment(id: string) {
  const { data, error } = await db().from("appointments").select("*").eq("id", id).maybeSingle();
  check(error, "load appointment");
  return data;
}

/** Calls reschedule_appointment(), which enforces the 2-reschedule / 2-hour policy. */
export async function rescheduleAppointment(id: string, start: string, end: string): Promise<RescheduleResult> {
  const { data, error } = await db().rpc("reschedule_appointment", {
    p_appointment_id: id,
    p_slot_start: start,
    p_slot_end: end,
  });
  check(error, "reschedule");
  return data!;
}

/**
 * A paid appointment that has no slot: the payment arrived after the hold
 * lapsed and someone else took the time (confirm_payment's NEEDS_NEW_SLOT).
 */
export async function getUnslottedPaidAppointment(patientId: string) {
  const { data, error } = await db()
    .from("appointments")
    .select("id, booking_code, amount_inr")
    .eq("patient_id", patientId)
    .eq("status", "EXPIRED")
    .not("razorpay_payment_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error, "load unslotted payment");
  return data;
}

/** Business rule 3: a report sent outside a booking chat is noted on the next appointment. */
export async function markReport(appointmentId: string): Promise<void> {
  const { error } = await db().from("appointments").update({ has_report: true }).eq("id", appointmentId);
  check(error, "mark report");
}
