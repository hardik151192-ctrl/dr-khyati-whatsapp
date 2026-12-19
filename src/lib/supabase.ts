import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Appointment, BotSettings, Database, Json } from "./database.types";
import { env } from "./env";

let client: SupabaseClient<Database> | undefined;

/**
 * Service-role (admin) client for webhooks, cron and the dashboard's server code.
 * It bypasses RLS, so an /admin route must call getAdmin() (supabase-auth.ts) first.
 * The browser client for the login page is in supabase-browser.ts.
 */
export function db(): SupabaseClient<Database> {
  client ??= createClient<Database>(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

export async function getBotSettings(): Promise<BotSettings> {
  const { data, error } = await db().from("bot_settings").select("*").eq("id", 1).single();
  if (error) throw new Error(`Could not load bot_settings: ${error.message}`);
  return data;
}

/**
 * Records an event for the dashboard log and the patient drawer's timeline.
 * Never throws: logging must not break a booking.
 */
export async function logEvent(
  eventType: string,
  payload: Json,
  ids: { patientId?: string; entityId?: string } = {},
): Promise<void> {
  const { error } = await db().from("audit_logs").insert({
    event_type: eventType,
    payload,
    patient_id: ids.patientId ?? null,
    entity_id: ids.entityId ?? null,
  });
  if (error) console.error("audit_logs insert failed", eventType, error.message);
}

// --- Patients and cases -----------------------------------------------------

/**
 * Business rule 4: call for every incoming message, before anything else.
 * Creates the patient as a NEW_LEAD the first time and refreshes last_message_at.
 */
export async function captureLead(
  phone: string,
  profileName: string | null,
): Promise<{ patientId: string; isNew: boolean }> {
  const { data, error } = await db().rpc("capture_lead", { p_phone: phone, p_profile_name: profileName });
  const row = data?.[0];
  if (error || !row) throw new Error(`Could not capture lead: ${error?.message ?? "no row"}`);
  return { patientId: row.patient_id, isNew: row.is_new };
}

/**
 * Business rule 6: the patient's case id if it is under 365 days old, else null.
 * Null means NEW_CASE (full intake, new-case fee); an id means FOLLOW_UP.
 */
export async function getActiveCaseId(patientId: string): Promise<string | null> {
  const { data, error } = await db().rpc("active_case", { p_patient_id: patientId });
  if (error) throw new Error(`Could not look up case: ${error.message}`);
  return data;
}

// --- Appointments -----------------------------------------------------------

const LIVE = ["CONFIRMED", "RESCHEDULED"] as const;
const HOLD_MINUTES = 15;

/**
 * Times already taken from now on: confirmed or rescheduled appointments and
 * payment holds under 15 minutes old. Pass to the slot functions in googleCalendar.ts.
 * `ignoreHoldsOf`: a patient's own unpaid holds don't block them, because
 * hold_slot() releases those when they hold a new slot.
 */
export async function getBookedIntervals(
  now = new Date(),
  ignoreHoldsOf?: string,
): Promise<{ start: Date; end: Date }[]> {
  const holdCutoff = new Date(now.getTime() - HOLD_MINUTES * 60_000).toISOString();
  const { data, error } = await db()
    .from("appointments")
    .select("slot_start, slot_end, status, patient_id")
    .gt("slot_end", now.toISOString())
    .or(`status.in.(${LIVE.join(",")}),and(status.eq.PENDING_PAYMENT,created_at.gt.${holdCutoff})`);
  if (error) throw new Error(`Could not load booked slots: ${error.message}`);
  return data
    .filter((a) => !(ignoreHoldsOf && a.status === "PENDING_PAYMENT" && a.patient_id === ignoreHoldsOf))
    .map((a) => ({ start: new Date(a.slot_start), end: new Date(a.slot_end) }));
}

export type CurrentAppointment = Pick<
  Appointment,
  "id" | "booking_code" | "visit_type" | "slot_start" | "slot_end" | "status" | "reschedule_count"
> & { case_number: string | null };

/**
 * "View My Appointment" and "Reschedule": the patient's next confirmed (or
 * rescheduled) appointment that has not started yet, with its case number.
 */
export async function getCurrentAppointment(patientId: string, now = new Date()): Promise<CurrentAppointment | null> {
  const { data, error } = await db()
    .from("appointments")
    .select("id, booking_code, visit_type, slot_start, slot_end, status, reschedule_count, case_id")
    .eq("patient_id", patientId)
    .in("status", [...LIVE])
    .gt("slot_start", now.toISOString())
    .order("slot_start")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not load appointment: ${error.message}`);
  if (!data) return null;

  let caseNumber: string | null = null;
  if (data.case_id) {
    const found = await db().from("cases").select("case_number").eq("id", data.case_id).maybeSingle();
    if (found.error) throw new Error(`Could not load case: ${found.error.message}`);
    caseNumber = found.data?.case_number ?? null;
  }
  return {
    id: data.id,
    booking_code: data.booking_code,
    visit_type: data.visit_type,
    slot_start: data.slot_start,
    slot_end: data.slot_end,
    status: data.status,
    reschedule_count: data.reschedule_count,
    case_number: caseNumber,
  };
}

/** True the first time a webhook event is seen, false for a redelivery. */
export async function claimWebhookEvent(
  source: "whatsapp" | "razorpay",
  eventId: string,
): Promise<boolean> {
  const { error } = await db().from("webhook_events").insert({ source, event_id: eventId });
  if (!error) return true;
  if (error.code === "23505") return false; // unique violation
  throw new Error(`Could not record webhook event: ${error.message}`);
}

/** Undo a claim when handling failed, so the provider's retry is processed. */
export async function releaseWebhookEvent(
  source: "whatsapp" | "razorpay",
  eventId: string,
): Promise<void> {
  const { error } = await db()
    .from("webhook_events")
    .delete()
    .eq("source", source)
    .eq("event_id", eventId);
  if (error) throw new Error(`Could not release webhook event: ${error.message}`);
}
