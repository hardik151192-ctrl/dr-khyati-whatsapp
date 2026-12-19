import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Appointment, Patient } from "@/lib/database.types";
import { afterPayment, finishConfirmedBooking } from "@/lib/jobs/payment";
import { runReminderJobs } from "@/lib/jobs/reminders";

// --- Fake database (the SQL itself is tested in schema.test.ts) --------------

const db = vi.hoisted(() => ({
  appointments: new Map<string, Record<string, unknown>>(),
  patients: new Map<string, Record<string, unknown>>(),
  caseNumbers: new Map<string, string>(),
  logs: [] as { event: string; payload: Record<string, unknown>; patientId?: string; entityId?: string }[],
  botActive: true,
  expired: 0,
  reminders: [] as Record<string, unknown>[],
  nudges: [] as Record<string, unknown>[],
  released: [] as string[],
  fail: new Set<string>(),
}));

vi.mock("@/lib/jobs/store", () => {
  const maybeFail = (name: string) => {
    if (db.fail.has(name)) throw new Error(`${name} is down`);
  };
  return {
    logEvent: async (event: string, payload: Record<string, unknown>, ids: { patientId?: string; entityId?: string } = {}) =>
      void db.logs.push({ event, payload, ...ids }),
    getBotSettings: async () => ({ bot_active: db.botActive }),
    getBookingDetails: async (id: string) => {
      const appointment = db.appointments.get(id) as Appointment | undefined;
      if (!appointment) return null;
      return {
        appointment,
        patient: db.patients.get(appointment.patient_id) as Patient,
        caseNumber: appointment.case_id ? db.caseNumbers.get(appointment.case_id) ?? null : null,
      };
    },
    setCalendarEventId: async (id: string, eventId: string) => void (db.appointments.get(id)!.calendar_event_id = eventId),
    expireStaleHolds: async () => {
      maybeFail("expire");
      return db.expired;
    },
    claimDueReminders: async () => db.reminders.splice(0),
    releaseReminder: async (id: string) => void db.released.push(id),
    claimDueNudges: async () => db.nudges.splice(0),
  };
});
vi.mock("google-auth-library", () => ({
  JWT: class {
    getAccessToken = async () => ({ token: "t" });
  },
}));

// --- Fake internet ------------------------------------------------------------

// Request bodies are read loosely: each test checks the fields it cares about.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = { url: string; method: string; body: Record<string, any> };
let calls: Call[] = [];
let failing = new Set<string>(); // "calendar" | "template" | "whatsapp"

async function fakeFetch(url: string, init: RequestInit): Promise<Response> {
  const body = init.body ? JSON.parse(String(init.body)) : {};
  calls.push({ url, method: init.method ?? "GET", body });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  if (url.includes("googleapis.com/calendar")) {
    return failing.has("calendar") ? json({ error: "down" }, 503) : json({ id: body.id });
  }
  if (url.includes("graph.facebook.com")) {
    if (failing.has("whatsapp") || (body.type === "template" && failing.has("template"))) {
      return json({ error: { message: "rejected", code: 132001 } }, 400);
    }
    return json({ messages: [{ id: "wamid.x" }] });
  }
  throw new Error(`Unexpected fetch ${url}`);
}

const whatsapp = () => calls.filter((c) => c.url.includes("graph.facebook.com")).map((c) => c.body);
const calendar = () => calls.filter((c) => c.url.includes("googleapis.com/calendar"));
const events = () => db.logs.map((l) => l.event);

const APPT = "11111111-2222-4333-8444-555555555555";
const PAID = { appointmentId: APPT, linkId: "plink_1", paymentId: "pay_1", amountInr: 500 };

beforeEach(() => {
  calls = [];
  failing = new Set();
  db.logs = [];
  db.botActive = true;
  db.expired = 0;
  db.reminders = [];
  db.nudges = [];
  db.released = [];
  db.fail = new Set();
  db.patients.set("p1", { id: "p1", phone: "919800000001", full_name: "Asha Patel", age: 34, gender: "F" });
  db.caseNumbers.set("c1", "DKP-2026-0001");
  db.appointments.set(APPT, {
    id: APPT,
    booking_code: "DKP-1001",
    patient_id: "p1",
    case_id: "c1",
    visit_type: "NEW_CASE",
    slot_start: "2026-12-21T04:30:00.000Z",
    slot_end: "2026-12-21T04:45:00.000Z",
    symptoms: "Fever for 3 days",
    has_report: true,
    amount_inr: 500,
    calendar_event_id: null,
  });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "token");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "sa@example.com");
  vi.stubEnv("GOOGLE_PRIVATE_KEY", "key");
  vi.stubEnv("GOOGLE_CALENDAR_ID", "dr@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// --- After payment ------------------------------------------------------------

test("confirmed payment: IST calendar event, then the confirmation template with IDs and Reschedule", async () => {
  await afterPayment("CONFIRMED", PAID);

  const [event] = calendar();
  expect(event.method).toBe("POST");
  expect(event.body.summary).toBe("[NEW_CASE] Asha Patel (DKP-1001) - WhatsApp Call");
  for (const line of ["Phone: +919800000001", "Age/Gender: 34 / Female", "Case #: DKP-2026-0001", "Symptoms: Fever for 3 days", "Report in WhatsApp: Yes"]) {
    expect(event.body.description).toContain(line);
  }
  expect(event.body.start).toEqual({ dateTime: "2026-12-21T04:30:00.000Z", timeZone: "Asia/Kolkata" });
  expect(db.appointments.get(APPT)!.calendar_event_id).toBe(APPT.replace(/-/g, ""));

  const [message] = whatsapp();
  expect(message.template.name).toBe("booking_confirmed_dr_khyati");
  expect(message.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual([
    "Asha Patel",
    "DKP-1001",
    "DKP-2026-0001",
    "Mon, 21 Dec, 10:00 AM IST",
  ]);
  expect(message.template.components[1]).toMatchObject({ sub_type: "quick_reply", parameters: [{ payload: "BTN_RESCHEDULE" }] });
  expect(events()).toEqual([]);
});

test("calendar down: booking stays confirmed, error logged, patient still told", async () => {
  failing.add("calendar");
  await finishConfirmedBooking(APPT, PAID);
  expect(db.logs[0]).toMatchObject({ event: "POST_PAYMENT_ERROR", patientId: "p1", entityId: APPT, payload: { stage: "calendar" } });
  expect(whatsapp()).toHaveLength(1);
});

test("template not approved: falls back to a message with the Reschedule button", async () => {
  failing.add("template");
  await finishConfirmedBooking(APPT);
  const [, fallback] = whatsapp();
  expect(fallback.interactive.body.text).toContain("Booking ID: *DKP-1001*");
  expect(fallback.interactive.action.buttons[0].reply.id).toBe("BTN_RESCHEDULE");
  expect(events()).toEqual(["TEMPLATE_SEND_FAILED"]);
});

test("WhatsApp down entirely: POST_PAYMENT_ERROR", async () => {
  failing.add("whatsapp");
  await finishConfirmedBooking(APPT);
  expect(events()).toEqual(["TEMPLATE_SEND_FAILED", "POST_PAYMENT_ERROR"]);
});

test("an existing calendar event is not created twice; a wrong amount is flagged", async () => {
  db.appointments.get(APPT)!.calendar_event_id = "evt1";
  await finishConfirmedBooking(APPT, { ...PAID, amountInr: 1 });
  expect(calendar()).toEqual([]);
  expect(events()).toEqual(["PAYMENT_AMOUNT_MISMATCH"]);
});

test("paid after the slot was taken: patient asked to pick a new slot", async () => {
  await afterPayment("NEEDS_NEW_SLOT", PAID);
  const [message] = whatsapp();
  expect(message.interactive.body.text).toContain("₹500");
  expect(message.interactive.action.buttons[0].reply).toEqual({ id: "BTN_RESCHEDULE", title: "Pick New Slot" });
  expect(calendar()).toEqual([]);
});

test("already processed or unknown payments do nothing", async () => {
  await afterPayment("ALREADY_PROCESSED", PAID);
  await afterPayment("NOT_FOUND", PAID);
  expect(calls).toEqual([]);
});

// --- Cron ---------------------------------------------------------------------

const reminder = { appointment_id: APPT, patient_id: "p1", phone: "919800000001", full_name: "Asha Patel", booking_code: "DKP-1001", slot_start: "2026-12-21T04:30:00.000Z" };

test("cron: expires holds, sends the 5-minute reminder, both nudges, and reports counts", async () => {
  db.expired = 2;
  db.reminders = [reminder];
  db.nudges = [
    { patient_id: "p2", phone: "919800000002", full_name: null, nudge_number: 1 },
    { patient_id: "p3", phone: "919800000003", full_name: "Ravi", nudge_number: 2 },
  ];
  const summary = await runReminderJobs();
  expect(summary).toEqual({
    expired_holds: 2,
    reminders_sent: 1,
    reminders_failed: 0,
    nudge_1_sent: 1,
    nudge_2_sent: 1,
    nudges_failed: 0,
    nudges_skipped: false,
    errors: [],
  });

  const [ready, nudge1, nudge2] = whatsapp();
  expect(ready.template.name).toBe("appointment_ready_5min");
  expect(ready.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(["Asha Patel", "10:00 AM IST"]);
  expect(nudge1.interactive.body.text).toMatch(/^Hi there/);
  expect(nudge1.interactive.action.buttons.map((b: { reply: unknown }) => b.reply)).toEqual([
    { id: "BTN_BOOK", title: "Book Now" },
    { id: "BTN_NOT_NOW", title: "Maybe Later" },
  ]);
  expect(nudge2.template).toMatchObject({ name: "health_nudge_followup" });
  expect(nudge2.template.components[0].parameters[0].text).toBe("Ravi");
  expect(events()).toEqual(["REMINDER_5M_SENT", "HEALTH_NUDGE_1_SENT", "HEALTH_NUDGE_2_SENT"]);
  expect(db.logs[0]).toMatchObject({ patientId: "p1", entityId: APPT });
});

test("cron: a failed reminder is released for a retry; a failed nudge is logged", async () => {
  failing.add("whatsapp");
  db.reminders = [reminder];
  db.nudges = [{ patient_id: "p2", phone: "919800000002", full_name: null, nudge_number: 1 }];
  const summary = await runReminderJobs();
  expect(summary).toMatchObject({ reminders_failed: 1, nudges_failed: 1 });
  expect(db.released).toEqual([APPT]);
  expect(events()).toEqual(["REMINDER_5M_FAILED", "HEALTH_NUDGE_1_FAILED"]);
});

test("cron: paused bot sends reminders but no nudges; one failing task does not stop the others", async () => {
  db.botActive = false;
  db.fail.add("expire");
  db.reminders = [reminder];
  db.nudges = [{ patient_id: "p2", phone: "919800000002", full_name: null, nudge_number: 1 }];
  const summary = await runReminderJobs();
  expect(summary).toMatchObject({ reminders_sent: 1, nudges_skipped: true, nudge_1_sent: 0 });
  expect(summary.errors).toEqual(["expire_holds: expire is down"]);
  expect(events()).toEqual(["CRON_ERROR", "REMINDER_5M_SENT"]);
});
