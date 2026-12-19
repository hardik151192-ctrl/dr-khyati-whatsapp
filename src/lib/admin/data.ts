import "server-only";
import type { AppointmentStatus, Json, Patient, VisitType } from "../database.types";
import { db, getBotSettings, logEvent } from "../supabase";
import { startOfDayIST } from "../time";
import type { FeesInput, SettingsInput } from "./validate";
import type { AppointmentRow, DashboardData, Kpis, LeadRow, LogRow, PatientDetails } from "./types";

/**
 * Dashboard reads and writes. Every caller must have checked getAdmin() first:
 * db() uses the secret key and bypasses RLS. Nothing here is cached, so the
 * doctor always sees live data.
 */

const HISTORY_DAYS = 30;
const LIST_LIMIT = 1000;
export const LOG_LIMIT = 50;

function check(error: { message: string } | null, action: string): void {
  if (error) throw new Error(`Could not ${action}: ${error.message}`);
}

// --- Reads --------------------------------------------------------------------

export async function loadDashboard(now = new Date()): Promise<DashboardData> {
  const [kpis, appointments, leads, settings, logs] = await Promise.all([
    loadKpis(now),
    loadAppointments(now),
    loadLeads(),
    getBotSettings(),
    loadAuditLogs(),
  ]);
  return { now: now.toISOString(), kpis, appointments, leads, settings, logs };
}

async function loadKpis(now: Date): Promise<Kpis> {
  const { data, error } = await db().rpc("admin_kpis", { p_now: now.toISOString() });
  check(error, "load KPIs");
  const row = data?.[0];
  return {
    todays_calls: row?.todays_calls ?? 0,
    monthly_bookings: row?.monthly_bookings ?? 0,
    monthly_revenue_inr: Number(row?.monthly_revenue_inr ?? 0),
    unbooked_leads: row?.unbooked_leads ?? 0,
  };
}

// The embedded selects below join through foreign keys in one request; their
// result shape is declared here because the hand-written Database type does
// not describe embedded rows.
type RawAppointment = {
  id: string;
  booking_code: string;
  status: AppointmentStatus;
  visit_type: VisitType;
  slot_start: string;
  slot_end: string;
  symptoms: string | null;
  has_report: boolean;
  reschedule_count: number;
  amount_inr: number;
  razorpay_payment_id: string | null;
  reminder_5m_sent: boolean;
  cases: { case_number: string } | null;
  patients: Pick<Patient, "id" | "full_name" | "phone" | "age" | "gender">;
};

const APPOINTMENT_COLUMNS =
  "id, booking_code, status, visit_type, slot_start, slot_end, symptoms, has_report, reschedule_count, amount_inr, " +
  "razorpay_payment_id, reminder_5m_sent, cases(case_number), patients(id, full_name, phone, age, gender)";

/** The last 30 days and everything upcoming. */
async function loadAppointments(now: Date): Promise<AppointmentRow[]> {
  const { data, error } = await db()
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .gte("slot_start", startOfDayIST(now, -HISTORY_DAYS).toISOString())
    .order("slot_start")
    .limit(LIST_LIMIT);
  check(error, "load appointments");
  return (data as unknown as RawAppointment[]).map((a) => ({
    id: a.id,
    booking_code: a.booking_code,
    status: a.status,
    visit_type: a.visit_type,
    slot_start: a.slot_start,
    slot_end: a.slot_end,
    symptoms: a.symptoms,
    has_report: a.has_report,
    reschedule_count: a.reschedule_count,
    amount_inr: a.amount_inr,
    paid: !!a.razorpay_payment_id,
    reminder_5m_sent: a.reminder_5m_sent,
    case_number: a.cases?.case_number ?? null,
    patient: a.patients,
  }));
}

/** Unbooked leads, plus any patient the doctor set a follow-up date for. */
async function loadLeads(): Promise<LeadRow[]> {
  const { data, error } = await db()
    .from("patients")
    .select("id, full_name, phone, lead_status, nudge_count, follow_up_date, last_message_at, last_nudge_at, created_at")
    .or("lead_status.in.(NEW_LEAD,DROPPED_OFF),follow_up_date.not.is.null")
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(LIST_LIMIT);
  check(error, "load leads");
  return data ?? [];
}

const LOG_COLUMNS = "id, patient_id, entity_id, event_type, payload, created_at, patients(full_name, phone)";
type RawLog = Omit<LogRow, "patient"> & { patients: LogRow["patient"] };
const toLogRow = ({ patients, ...log }: RawLog): LogRow => ({ ...log, patient: patients });

/** Latest audit log rows, optionally of one event type. */
export async function loadAuditLogs(eventType?: string): Promise<LogRow[]> {
  let query = db().from("audit_logs").select(LOG_COLUMNS).order("id", { ascending: false }).limit(LOG_LIMIT);
  if (eventType) query = query.eq("event_type", eventType);
  const { data, error } = await query;
  check(error, "load audit logs");
  return (data as unknown as RawLog[]).map(toLogRow);
}

export async function loadPatientDetails(patientId: string, now = new Date()): Promise<PatientDetails | null> {
  const patient = await db().from("patients").select("*").eq("id", patientId).maybeSingle();
  check(patient.error, "load patient");
  if (!patient.data) return null;

  const [activeCase, appointments, timeline] = await Promise.all([
    db()
      .from("cases")
      .select("case_number, opened_at, expires_at")
      .eq("patient_id", patientId)
      .eq("status", "ACTIVE")
      .gt("expires_at", now.toISOString())
      .maybeSingle(),
    db()
      .from("appointments")
      .select("id, booking_code, status, visit_type, slot_start, amount_inr")
      .eq("patient_id", patientId)
      .neq("status", "EXPIRED")
      .order("slot_start", { ascending: false })
      .limit(10),
    db()
      .from("audit_logs")
      .select(LOG_COLUMNS)
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(200),
  ]);
  check(activeCase.error, "load case");
  check(appointments.error, "load patient appointments");
  check(timeline.error, "load timeline");

  return {
    patient: patient.data,
    activeCase: activeCase.data,
    appointments: appointments.data ?? [],
    timeline: (timeline.data as unknown as RawLog[]).map(toLogRow),
  };
}

// --- Writes -------------------------------------------------------------------

/** Mark Completed. Only a confirmed or rescheduled appointment can be completed. */
export async function completeAppointment(appointmentId: string): Promise<boolean> {
  const { data, error } = await db()
    .from("appointments")
    .update({ status: "COMPLETED" })
    .eq("id", appointmentId)
    .in("status", ["CONFIRMED", "RESCHEDULED"])
    .select("id, booking_code, patient_id");
  check(error, "complete appointment");
  const appt = data?.[0];
  if (!appt) return false;
  await logEvent("APPOINTMENT_COMPLETED", { booking_code: appt.booking_code }, { patientId: appt.patient_id, entityId: appt.id });
  return true;
}

export async function savePatientNotes(
  patientId: string,
  fields: { doctor_notes: string | null; follow_up_date: string | null },
): Promise<void> {
  const { error } = await db().from("patients").update(fields).eq("id", patientId);
  check(error, "save notes");
  // The notes themselves stay out of the log: they are private.
  await logEvent("DOCTOR_NOTES_UPDATED", { follow_up_date: fields.follow_up_date }, { patientId });
}

export async function setBotActive(active: boolean): Promise<void> {
  const { error } = await db().from("bot_settings").update({ bot_active: active }).eq("id", 1);
  check(error, "update bot status");
  await logEvent(active ? "BOT_RESUMED" : "BOT_PAUSED", {});
}

export async function saveClinicSettings(values: SettingsInput): Promise<void> {
  const { error } = await db().from("bot_settings").update(values).eq("id", 1);
  check(error, "save settings");
  await logEvent("SETTINGS_UPDATED", values as unknown as Json);
}

export type FeeChange = { before: FeesInput; after: FeesInput; changed: boolean };

export async function getBookingFees(): Promise<FeesInput> {
  const s = await getBotSettings();
  return { new_case_fee_inr: s.new_case_fee_inr, followup_fee_inr: s.followup_fee_inr };
}

/**
 * Sets the booking amounts the bot quotes and charges. A patient is charged the
 * fee shown on their review card, fixed when they pick a time, so links already
 * sent keep their amount. Logs BOOKING_FEES_UPDATED with old and new values.
 */
export async function updateBookingFees(fees: FeesInput): Promise<FeeChange> {
  const before = await getBookingFees();
  const changed =
    before.new_case_fee_inr !== fees.new_case_fee_inr || before.followup_fee_inr !== fees.followup_fee_inr;
  if (!changed) return { before, after: before, changed };
  const { error } = await db().from("bot_settings").update(fees).eq("id", 1);
  check(error, "save booking fees");
  await logEvent("BOOKING_FEES_UPDATED", { before, after: fees } as unknown as Json);
  return { before, after: fees, changed };
}

export type ReminderTarget = {
  id: string;
  booking_code: string;
  status: AppointmentStatus;
  slot_start: string;
  patient: { id: string; phone: string; full_name: string | null };
};

export async function getReminderTarget(appointmentId: string): Promise<ReminderTarget | null> {
  const { data, error } = await db()
    .from("appointments")
    .select("id, booking_code, status, slot_start, patients(id, phone, full_name)")
    .eq("id", appointmentId)
    .maybeSingle();
  check(error, "load appointment");
  if (!data) return null;
  const { patients, ...rest } = data as unknown as Omit<ReminderTarget, "patient"> & { patients: ReminderTarget["patient"] };
  return { ...rest, patient: patients };
}

export async function markReminderSent(appointmentId: string): Promise<void> {
  const { error } = await db().from("appointments").update({ reminder_5m_sent: true }).eq("id", appointmentId);
  check(error, "mark reminder sent");
}
