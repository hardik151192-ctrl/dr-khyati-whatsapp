/**
 * In-memory stand-in for src/lib/bot/store.ts. The SQL functions it imitates
 * (hold_slot, reschedule_appointment ...) are tested for real in schema.test.ts.
 */
import type { Appointment, BotSettings, Patient, RescheduleResult } from "@/lib/database.types";
import type { Session, Step, TempData } from "@/lib/bot/types";

type Log = { event: string; payload: unknown; patientId?: string; entityId?: string };

export const state = {
  now: new Date(),
  patients: new Map<string, Patient>(),
  sessions: new Map<string, Session>(),
  appointments: [] as Appointment[],
  cases: [] as { id: string; patient_id: string; case_number: string; active: boolean }[],
  logs: [] as Log[],
  settings: {} as BotSettings,
  nextCode: 1001,
  failNext: null as string | null, // name of a store function to throw once
};

export function resetState(now: Date) {
  state.now = now;
  state.patients.clear();
  state.sessions.clear();
  state.appointments = [];
  state.cases = [];
  state.logs = [];
  state.nextCode = 1001;
  state.failNext = null;
  state.settings = {
    id: 1,
    bot_active: true,
    new_case_fee_inr: 500,
    followup_fee_inr: 300,
    slot_duration_mins: 15,
    clinic_contact_number: "+91 98000 00000",
    working_days: [1, 2, 3, 4, 5, 6],
    work_start: "10:00:00",
    work_end: "18:00:00",
  };
}

let ids = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
const LIVE = ["CONFIRMED", "RESCHEDULED"];
const overlaps = (a: { slot_start: string; slot_end: string }, start: string, end: string) =>
  new Date(a.slot_start) < new Date(end) && new Date(a.slot_end) > new Date(start);
const isLiveOrHeld = (a: Appointment) =>
  LIVE.includes(a.status) || (a.status === "PENDING_PAYMENT" && state.now.getTime() - new Date(a.created_at).getTime() < 15 * 60_000);

function maybeFail(name: string) {
  if (state.failNext === name) {
    state.failNext = null;
    throw new Error(`${name} failed (test)`);
  }
}

export function addPatient(fields: Partial<Patient> & { phone: string }): Patient {
  const p: Patient = {
    id: uuid(),
    full_name: null,
    age: null,
    gender: null,
    lead_status: "NEW_LEAD",
    nudge_count: 0,
    follow_up_date: null,
    doctor_notes: null,
    last_message_at: null,
    last_nudge_at: null,
    bot_muted: false,
    created_at: state.now.toISOString(),
    ...fields,
  };
  state.patients.set(p.id, p);
  return p;
}

export function addCase(patientId: string, caseNumber = "DKP-2026-0001") {
  const c = { id: uuid(), patient_id: patientId, case_number: caseNumber, active: true };
  state.cases.push(c);
  return c;
}

export function addAppointment(fields: Partial<Appointment> & { patient_id: string; slot_start: string }): Appointment {
  const a: Appointment = {
    id: uuid(),
    booking_code: `DKP-${state.nextCode++}`,
    case_id: null,
    visit_type: "NEW_CASE",
    slot_end: new Date(new Date(fields.slot_start).getTime() + 15 * 60_000).toISOString(),
    symptoms: "cough",
    has_report: false,
    status: "CONFIRMED",
    reschedule_count: 0,
    razorpay_link_id: null,
    razorpay_payment_id: "pay_x",
    amount_inr: 500,
    calendar_event_id: null,
    reminder_24h_sent: false,
    reminder_5m_sent: false,
    created_at: state.now.toISOString(),
    ...fields,
  };
  state.appointments.push(a);
  return a;
}

export const fakeStore = {
  SESSION_TTL_MS: 24 * 60 * 60_000,

  async captureLead(phone: string, profileName: string | null) {
    maybeFail("captureLead");
    const found = [...state.patients.values()].find((p) => p.phone === phone);
    if (found) {
      found.last_message_at = state.now.toISOString();
      return { patientId: found.id, isNew: false };
    }
    const p = addPatient({ phone, last_message_at: state.now.toISOString() });
    state.logs.push({ event: "LEAD_CAPTURED", payload: { profile_name: profileName }, patientId: p.id });
    return { patientId: p.id, isNew: true };
  },
  async getBotSettings() {
    return { ...state.settings };
  },
  async getActiveCaseId(patientId: string) {
    return state.cases.find((c) => c.patient_id === patientId && c.active)?.id ?? null;
  },
  async getBookedIntervals(_now: Date, ignoreHoldsOf?: string) {
    return state.appointments
      .filter(isLiveOrHeld)
      .filter((a) => !(ignoreHoldsOf && a.status === "PENDING_PAYMENT" && a.patient_id === ignoreHoldsOf))
      .map((a) => ({ start: new Date(a.slot_start), end: new Date(a.slot_end) }));
  },
  async getCurrentAppointment(patientId: string, now: Date) {
    const a = state.appointments
      .filter((x) => x.patient_id === patientId && LIVE.includes(x.status) && new Date(x.slot_start) > now)
      .sort((x, y) => x.slot_start.localeCompare(y.slot_start))[0];
    if (!a) return null;
    return { ...a, case_number: state.cases.find((c) => c.id === a.case_id)?.case_number ?? null };
  },
  async logEvent(event: string, payload: unknown, ids: { patientId?: string; entityId?: string } = {}) {
    state.logs.push({ event, payload, ...ids });
  },

  async getSession(phone: string) {
    maybeFail("getSession");
    return state.sessions.get(phone) ?? null;
  },
  async saveSession(phone: string, step: Step, data: TempData) {
    state.sessions.set(phone, { step, data: structuredClone(data), updatedAt: state.now.toISOString() });
  },
  async clearSession(phone: string) {
    state.sessions.delete(phone);
  },
  async claimStep(phone: string, from: Step) {
    const s = state.sessions.get(phone);
    if (s?.step !== from) return false;
    s.step = "PROCESSING";
    return true;
  },

  async getPatient(id: string) {
    return { ...state.patients.get(id)! };
  },
  async updatePatient(id: string, fields: Partial<Patient>) {
    Object.assign(state.patients.get(id)!, fields);
  },

  async holdSlot(input: {
    patientId: string;
    caseId: string | null;
    visitType: Appointment["visit_type"];
    start: string;
    end: string;
    symptoms: string;
    hasReport: boolean;
    amountInr: number;
  }) {
    if (state.appointments.some((a) => isLiveOrHeld(a) && a.patient_id !== input.patientId && overlaps(a, input.start, input.end))) {
      return null;
    }
    for (const a of state.appointments) {
      if (a.patient_id === input.patientId && a.status === "PENDING_PAYMENT") a.status = "EXPIRED";
    }
    const a = addAppointment({
      patient_id: input.patientId,
      case_id: input.caseId,
      visit_type: input.visitType,
      slot_start: input.start,
      slot_end: input.end,
      symptoms: input.symptoms,
      has_report: input.hasReport,
      amount_inr: input.amountInr,
      status: "PENDING_PAYMENT",
      razorpay_payment_id: null,
    });
    return { id: a.id, bookingCode: a.booking_code };
  },
  async getPendingLinkIds(patientId: string) {
    return state.appointments
      .filter((a) => a.patient_id === patientId && a.status === "PENDING_PAYMENT" && a.razorpay_link_id)
      .map((a) => a.razorpay_link_id!);
  },
  async setPaymentLink(id: string, linkId: string) {
    state.appointments.find((a) => a.id === id)!.razorpay_link_id = linkId;
  },
  async expireHold(id: string) {
    const a = state.appointments.find((x) => x.id === id)!;
    if (a.status === "PENDING_PAYMENT") a.status = "EXPIRED";
  },
  async getAppointment(id: string) {
    return state.appointments.find((a) => a.id === id) ?? null;
  },
  async rescheduleAppointment(id: string, start: string, end: string): Promise<RescheduleResult> {
    const a = state.appointments.find((x) => x.id === id);
    if (!a || !a.razorpay_payment_id) return "NOT_ALLOWED";
    const firstSlot = a.status === "EXPIRED";
    if (!firstSlot && a.reschedule_count >= 2) return "LIMIT_REACHED";
    if (!firstSlot && new Date(a.slot_start).getTime() <= state.now.getTime() + 2 * 60 * 60_000) return "TOO_LATE";
    if (state.appointments.some((x) => x.id !== id && isLiveOrHeld(x) && overlaps(x, start, end))) return "SLOT_TAKEN";
    Object.assign(a, {
      slot_start: start,
      slot_end: end,
      status: firstSlot ? "CONFIRMED" : "RESCHEDULED",
      reschedule_count: a.reschedule_count + (firstSlot ? 0 : 1),
    });
    state.logs.push({ event: "APPOINTMENT_RESCHEDULED", payload: { to: start }, patientId: a.patient_id, entityId: id });
    return "OK";
  },
  async getUnslottedPaidAppointment(patientId: string) {
    return (
      state.appointments
        .filter((a) => a.patient_id === patientId && a.status === "EXPIRED" && a.razorpay_payment_id)
        .at(-1) ?? null
    );
  },
  async markReport(id: string) {
    state.appointments.find((a) => a.id === id)!.has_report = true;
  },
};
