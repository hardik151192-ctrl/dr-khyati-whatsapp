import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handleMessage } from "@/lib/bot/router";
import type { IncomingMessage } from "@/lib/whatsapp";
import { addAppointment, addCase, addPatient, resetState, state } from "./fakeStore";

vi.mock("@/lib/bot/store", async () => (await import("./fakeStore")).fakeStore);
const finished: string[] = [];
vi.mock("@/lib/jobs/payment", () => ({
  finishConfirmedBooking: async (id: string) => void finished.push(id),
}));
vi.mock("google-auth-library", () => ({
  JWT: class {
    getAccessToken = async () => ({ token: "t" });
  },
}));

// Saturday 19 Dec 2026, 10:05 AM IST
const NOW = new Date("2026-12-19T04:35:00Z");
const PHONE = "919800000001";

// --- A fake internet: Meta, Google Calendar and Razorpay ---------------------

type Sent = { type: string; text: string; buttons: string[]; rows: string[]; rowTitles: string[]; template?: string; params?: string[] };
let outbox: Sent[] = [];
let razorpay: { url: string; body: Record<string, unknown> }[] = [];
let calendarPatches: string[] = [];
let failRazorpay = false;
let failTemplates = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function fakeFetch(url: string, init: RequestInit): Promise<Response> {
  const body = init.body ? JSON.parse(String(init.body)) : {};
  if (url.includes("graph.facebook.com")) {
    if (body.type === "template" && failTemplates) return json({ error: { message: "Template not found", code: 132001 } }, 404);
    const interactive = body.interactive;
    outbox.push({
      type: body.type,
      text: body.text?.body ?? interactive?.body?.text ?? "",
      buttons: interactive?.action?.buttons?.map((b: { reply: { id: string } }) => b.reply.id) ?? [],
      rows: interactive?.action?.sections?.flatMap((s: { rows: { id: string }[] }) => s.rows.map((r) => r.id)) ?? [],
      rowTitles: interactive?.action?.sections?.flatMap((s: { rows: { title: string }[] }) => s.rows.map((r) => r.title)) ?? [],
      template: body.template?.name,
      params: body.template?.components?.[0]?.parameters?.map((p: { text: string }) => p.text),
    });
    return json({ messages: [{ id: `wamid.${outbox.length}` }] });
  }
  if (url.endsWith("/freeBusy")) return json({ calendars: { "dr@example.com": { busy: [] } } });
  if (url.includes("/events/")) {
    calendarPatches.push(url.split("/events/")[1]);
    return json({});
  }
  if (url.includes("api.razorpay.com")) {
    razorpay.push({ url, body });
    if (url.endsWith("/cancel")) return json({ id: "cancelled" });
    if (failRazorpay) return json({ error: { description: "Server error" } }, 500);
    return json({ id: `plink_${razorpay.length}`, short_url: `https://rzp.io/i/${razorpay.length}` });
  }
  throw new Error(`Unexpected fetch ${url}`);
}

beforeEach(() => {
  resetState(NOW);
  outbox = [];
  razorpay = [];
  calendarPatches = [];
  failRazorpay = false;
  failTemplates = false;
  finished.length = 0;
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "token");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "sa@example.com");
  vi.stubEnv("GOOGLE_PRIVATE_KEY", "key");
  vi.stubEnv("GOOGLE_CALENDAR_ID", "dr@example.com");
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// --- Talking to the bot -----------------------------------------------------

let msgId = 0;
async function send(fields: Partial<IncomingMessage>): Promise<Sent[]> {
  outbox = [];
  await handleMessage(
    { id: `m${++msgId}`, from: PHONE, type: "text", profileName: "Asha", text: null, replyId: null, hasMedia: false, ...fields },
    NOW,
  );
  return outbox;
}
const say = (text: string) => send({ text });
const tap = (replyId: string) => send({ type: "interactive", replyId, text: replyId });
const sendReport = () => send({ type: "document", hasMedia: true });
const step = () => state.sessions.get(PHONE)?.step;
const data = () => state.sessions.get(PHONE)?.data;
const patient = () => [...state.patients.values()].find((p) => p.phone === PHONE)!;
const events = () => state.logs.map((l) => l.event);

async function walkNewCaseToReview() {
  await tap("BTN_BOOK");
  await say("Asha Patel");
  await say("34");
  await tap("BTN_GENDER_F");
  await say("Fever and cough for 3 days");
  await sendReport();
  await tap("DATE:2026-12-21");
  return tap("SLOT:2026-12-21T04:30:00.000Z");
}

// --- Welcome, lead capture, pause -------------------------------------------

test("Hi: lead captured once, welcome menu with the 3 buttons", async () => {
  const sent = await say("Hi");
  expect(sent).toHaveLength(1);
  expect(sent[0].buttons).toEqual(["BTN_BOOK", "BTN_VIEW", "BTN_RESCHEDULE"]);
  expect(patient().lead_status).toBe("NEW_LEAD");
  await say("hello");
  expect(events().filter((e) => e === "LEAD_CAPTURED")).toHaveLength(1);
  expect(state.logs[0].patientId).toBe(patient().id);
});

test("any message with no session gets the menu; Hi resets a half-done chat", async () => {
  expect((await say("what are the fees?"))[0].buttons).toContain("BTN_BOOK");
  await tap("BTN_BOOK");
  expect(step()).toBe("ASK_NAME");
  await say("Menu");
  expect(step()).toBeUndefined();
});

test("paused bot: still captures the lead, replies with the clinic number and stops", async () => {
  state.settings.bot_active = false;
  const sent = await say("Hi");
  expect(sent.map((s) => s.text)).toEqual([
    "Dr. Khyati Patel's online booking is temporarily paused. Please contact +91 98000 00000.",
  ]);
  expect(events()).toEqual(["LEAD_CAPTURED"]);
});

test("a muted number gets no reply", async () => {
  addPatient({ phone: PHONE, bot_muted: true });
  expect(await say("Hi")).toEqual([]);
});

test("STOP mutes the bot (even while paused), START turns it back on", async () => {
  await say("Hi");
  await tap("BTN_BOOK");
  let sent = await say("STOP");
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toMatch(/won't get any more messages/);
  const patient = [...state.patients.values()].find((p) => p.phone === PHONE)!;
  expect(patient.bot_muted).toBe(true);
  expect(step()).toBeUndefined();

  expect(await say("Hi")).toEqual([]);
  expect(await say("stop")).toEqual([]); // no second confirmation

  state.settings.bot_active = false;
  sent = await say("Start");
  expect(patient.bot_muted).toBe(false);
  expect(sent.map((s) => s.text)[0]).toMatch(/Welcome back/);
  expect(sent.at(-1)!.text).toMatch(/temporarily paused/);

  state.settings.bot_active = true;
  sent = await say("START");
  expect(sent[0].buttons).toEqual(["BTN_BOOK", "BTN_VIEW", "BTN_RESCHEDULE"]);
  expect(events()).toEqual(expect.arrayContaining(["PATIENT_OPTED_OUT", "PATIENT_OPTED_IN"]));
});

// --- Path B: new case -------------------------------------------------------

test("new case: intake with validation, report, date then time, review card", async () => {
  let sent = await tap("BTN_BOOK");
  expect(sent[0].text).toContain("New Case");
  expect(sent[0].text).toContain("₹500");
  expect(data()).toMatchObject({ visit_type: "NEW_CASE", case_id: null });

  expect((await say("A"))[0].text).toMatch(/valid full name/);
  expect(step()).toBe("ASK_NAME");
  await say("Asha  Patel");
  expect((await say("abc"))[0].text).toMatch(/between 1 and 120/);
  expect((await say("150"))[0].text).toMatch(/between 1 and 120/);
  sent = await say("34");
  expect(sent[0].buttons).toEqual(["BTN_GENDER_M", "BTN_GENDER_F"]);
  await tap("BTN_GENDER_F");
  expect(step()).toBe("ASK_SYMPTOMS");
  sent = await say("Fever and cough for 3 days");
  expect(sent[0].buttons).toEqual(["BTN_SKIP_REPORT"]);

  // Report: noted, never downloaded (the fake internet would reject any other URL).
  sent = await sendReport();
  expect(sent[0].text).toBe("Report received!");
  expect(sent[1].type).toBe("interactive");
  expect(sent[1].rows).toEqual(["DATE:2026-12-19", "DATE:2026-12-21", "DATE:2026-12-22", "MORE_DATES"]);
  expect(data()).toMatchObject({ full_name: "Asha Patel", age: 34, gender: "F", has_report: true, date_offset: 0 });

  sent = await tap("MORE_DATES");
  expect(sent[0].rows).toEqual(["DATE:2026-12-23", "DATE:2026-12-24", "DATE:2026-12-25", "MORE_DATES"]);
  expect(data()?.date_offset).toBe(3);

  sent = await tap("DATE:2026-12-21");
  expect(step()).toBe("PICK_TIME");
  expect(sent[0].rows).toHaveLength(10);
  expect(sent[0].rowTitles.slice(0, 2)).toEqual(["10:00 AM IST", "10:15 AM IST"]);
  expect(sent[0].rows[9]).toBe("MORE_TIMES:2026-12-21:1");
  sent = await tap("MORE_TIMES:2026-12-21:1");
  expect(sent[0].rowTitles[0]).toBe("12:15 PM IST");

  sent = await tap("SLOT:2026-12-21T04:30:00.000Z");
  expect(step()).toBe("REVIEW_BOOKING");
  expect(sent[0].buttons).toEqual(["BTN_CONFIRM_PAY", "BTN_EDIT_DETAILS"]);
  for (const line of [
    "Name: Asha Patel",
    "Age: 34",
    "Gender: Female",
    "Visit Type: New Case",
    "Mon, 21 Dec, 10:00 AM IST",
    "Report Attached: Yes",
    "Fee: *₹500*",
  ]) {
    expect(sent[0].text).toContain(line);
  }
});

test("Confirm & Pay: details saved, DKP booking code, 15-minute hold, INR link, session cleared", async () => {
  await walkNewCaseToReview();
  const sent = await tap("BTN_CONFIRM_PAY");

  const appt = state.appointments[0];
  expect(appt).toMatchObject({
    booking_code: "DKP-1001",
    status: "PENDING_PAYMENT",
    visit_type: "NEW_CASE",
    amount_inr: 500,
    symptoms: "Fever and cough for 3 days",
    has_report: true,
    slot_start: "2026-12-21T04:30:00.000Z",
    slot_end: "2026-12-21T04:45:00.000Z",
    razorpay_link_id: "plink_1",
  });
  expect(patient()).toMatchObject({ full_name: "Asha Patel", age: 34, gender: "F" });
  expect(razorpay[0].body).toMatchObject({
    amount: 50000,
    currency: "INR",
    reference_id: "DKP-1001",
    notes: { appointment_id: appt.id, booking_code: "DKP-1001" },
  });
  expect(sent[0].text).toContain("DKP-1001");
  expect(sent[0].text).toContain("15 minutes");
  expect(sent[0].text).toContain("https://rzp.io/i/1");
  expect(step()).toBeUndefined();
  const log = state.logs.find((l) => l.event === "PAYMENT_LINK_SENT")!;
  expect(log).toMatchObject({ patientId: patient().id, entityId: appt.id });
  expect(log.payload).toMatchObject({ booking_code: "DKP-1001", amount_inr: 500 });

  // A second tap on the same button does not create a second hold.
  await tap("BTN_CONFIRM_PAY");
  expect(state.appointments).toHaveLength(1);
});

test("Confirm & Pay re-checks the slot: if just taken, the patient picks another time", async () => {
  await walkNewCaseToReview();
  const other = addPatient({ phone: "919800000002" });
  addAppointment({ patient_id: other.id, slot_start: "2026-12-21T04:30:00.000Z" });

  const sent = await tap("BTN_CONFIRM_PAY");
  expect(sent[0].text).toMatch(/just taken/);
  expect(sent[1].rows).not.toContain("SLOT:2026-12-21T04:30:00.000Z");
  expect(step()).toBe("PICK_TIME");
  expect(state.appointments).toHaveLength(1); // only the other patient's
});

test("a failed payment link releases the hold and lets the patient try again", async () => {
  await walkNewCaseToReview();
  failRazorpay = true;
  const sent = await tap("BTN_CONFIRM_PAY");
  expect(sent[0].text).toMatch(/could not create your payment link/);
  expect(sent[1].buttons).toEqual(["BTN_CONFIRM_PAY", "BTN_EDIT_DETAILS"]);
  expect(state.appointments[0].status).toBe("EXPIRED");
  expect(step()).toBe("REVIEW_BOOKING");
  expect(events()).toContain("PAYMENT_LINK_FAILED");

  failRazorpay = false;
  await tap("BTN_CONFIRM_PAY");
  expect(state.appointments[1]).toMatchObject({ status: "PENDING_PAYMENT", booking_code: "DKP-1002" });
});

test("a new hold cancels the patient's earlier unpaid payment link", async () => {
  await walkNewCaseToReview();
  await tap("BTN_CONFIRM_PAY");
  await walkNewCaseToReview();
  await tap("BTN_CONFIRM_PAY");
  expect(razorpay.map((r) => r.url.split("/v1")[1])).toContain("/payment_links/plink_1/cancel");
  expect(state.appointments.map((a) => a.status)).toEqual(["EXPIRED", "PENDING_PAYMENT"]);
});

test("Edit Details: back to the name for a new case, answers kept, slot dropped", async () => {
  await walkNewCaseToReview();
  const sent = await tap("BTN_EDIT_DETAILS");
  expect(step()).toBe("ASK_NAME");
  expect(sent[0].text).toMatch(/full name/);
  expect(data()).toMatchObject({ full_name: "Asha Patel", has_report: true });
  expect(data()?.slot_start).toBeUndefined();
});

// --- Path A: follow-up ------------------------------------------------------

test("follow-up within a year: greeted by name, skips age/gender, ₹300, linked to the case", async () => {
  const p = addPatient({ phone: PHONE, full_name: "Asha Patel", age: 34, gender: "F", lead_status: "BOOKED" });
  const c = addCase(p.id);

  let sent = await tap("BTN_BOOK");
  expect(sent[0].text).toBe(
    "Welcome back, Asha Patel! Would you like to book a Follow-Up WhatsApp Video Consultation with Dr. Khyati Patel (Fee: ₹300)?",
  );
  expect(sent[0].buttons).toEqual(["BTN_CONFIRM_FOLLOWUP", "BTN_NOT_NOW"]);
  expect(data()).toMatchObject({ visit_type: "FOLLOW_UP", case_id: c.id });

  sent = await tap("BTN_CONFIRM_FOLLOWUP");
  expect(sent[0].text).toMatch(/update on your symptoms/);
  await say("Much better, mild cough");
  await tap("BTN_SKIP_REPORT");
  await tap("DATE:2026-12-21");
  sent = await tap("SLOT:2026-12-21T04:45:00.000Z");
  expect(sent[0].text).toContain("Visit Type: Follow-Up");
  expect(sent[0].text).toContain("Age: 34");
  expect(sent[0].text).toContain("Report Attached: No");
  expect(sent[0].text).toContain("₹300");

  await tap("BTN_EDIT_DETAILS");
  expect(step()).toBe("ASK_SYMPTOMS");
  await say("Much better, mild cough");
  await tap("BTN_SKIP_REPORT");
  await tap("DATE:2026-12-21");
  await tap("SLOT:2026-12-21T04:45:00.000Z");
  await tap("BTN_CONFIRM_PAY");
  expect(state.appointments[0]).toMatchObject({ visit_type: "FOLLOW_UP", case_id: c.id, amount_inr: 300 });
});

test("Not Now: lead marked DROPPED_OFF, chat cleared", async () => {
  const p = addPatient({ phone: PHONE, full_name: "Asha Patel" });
  addCase(p.id);
  await tap("BTN_BOOK");
  const sent = await tap("BTN_NOT_NOW");
  expect(sent[0].text).toMatch(/Whenever you're ready/);
  expect(patient().lead_status).toBe("DROPPED_OFF");
  expect(step()).toBeUndefined();
  expect(events()).toContain("LEAD_DROPPED_OFF");
});

// --- View and reschedule ----------------------------------------------------

test("View My Appointment: card with booking and case IDs and a Reschedule button", async () => {
  expect((await tap("BTN_VIEW"))[0]).toMatchObject({ buttons: ["BTN_BOOK"], text: expect.stringMatching(/no upcoming/) });

  const p = patient();
  const c = addCase(p.id, "DKP-2026-0007");
  addAppointment({ patient_id: p.id, case_id: c.id, slot_start: "2026-12-22T05:00:00.000Z", reschedule_count: 1 });
  const [card] = await tap("BTN_VIEW");
  expect(card.buttons).toEqual(["BTN_RESCHEDULE"]);
  for (const line of ["Booking ID: *DKP-1001*", "Case ID: DKP-2026-0007", "Tue, 22 Dec, 10:30 AM IST", "New Case", "1/2"]) {
    expect(card.text).toContain(line);
  }
});

test("reschedule blocked after 2 reschedules or within 2 hours, with the policy text", async () => {
  const p = addPatient({ phone: PHONE });
  const a = addAppointment({ patient_id: p.id, slot_start: "2026-12-22T05:00:00.000Z", reschedule_count: 2 });
  const policy =
    "You have reached the maximum of 2 reschedules (or your slot is less than 2 hours away). " +
    "As per clinic policy, no refund is applicable. Please contact the clinic directly at +91 98000 00000.";
  expect((await say("reschedule"))[0].text).toBe(policy);
  expect(state.logs.at(-1)).toMatchObject({ event: "RESCHEDULE_BLOCKED", patientId: p.id, entityId: a.id });

  a.reschedule_count = 0;
  a.slot_start = "2026-12-19T06:00:00.000Z"; // 11:30 AM IST today, 85 minutes away
  expect((await tap("BTN_RESCHEDULE"))[0].text).toBe(policy);
  expect(step()).toBeUndefined();
});

test("reschedule: pick a new date and time, calendar moved, template sent", async () => {
  const p = addPatient({ phone: PHONE, full_name: "Asha Patel" });
  const a = addAppointment({ patient_id: p.id, slot_start: "2026-12-22T05:00:00.000Z", calendar_event_id: "evt1" });

  let sent = await tap("BTN_RESCHEDULE");
  expect(step()).toBe("RESCHEDULE_PICK_DATE");
  expect(data()).toMatchObject({ appointment_id: a.id, date_offset: 0 });
  expect(sent[0].text).toContain("reschedules used: 0/2");
  await tap("DATE:2026-12-23");
  expect(step()).toBe("RESCHEDULE_PICK_TIME");
  sent = await tap("SLOT:2026-12-23T06:00:00.000Z");

  expect(a).toMatchObject({ slot_start: "2026-12-23T06:00:00.000Z", status: "RESCHEDULED", reschedule_count: 1 });
  expect(calendarPatches).toEqual(["evt1"]);
  expect(sent[0]).toMatchObject({
    template: "booking_rescheduled_dr_khyati",
    params: ["Asha Patel", "DKP-1001", "Wed, 23 Dec, 11:30 AM IST"],
  });
  expect(step()).toBeUndefined();
  expect(events()).toContain("APPOINTMENT_RESCHEDULED");
});

test("reschedule confirmation falls back to text if the template is not approved", async () => {
  const p = addPatient({ phone: PHONE, full_name: "Asha Patel" });
  addAppointment({ patient_id: p.id, slot_start: "2026-12-22T05:00:00.000Z" });
  failTemplates = true;
  await tap("BTN_RESCHEDULE");
  await tap("DATE:2026-12-23");
  const sent = await tap("SLOT:2026-12-23T06:00:00.000Z");
  expect(sent.at(-1)?.text).toContain("rescheduled to *Wed, 23 Dec, 11:30 AM IST*");
  expect(events()).toEqual(expect.arrayContaining(["TEMPLATE_SEND_FAILED", "CALENDAR_UPDATE_SKIPPED"]));
});

// --- Reports, odd input, errors ---------------------------------------------

test("a report sent outside a booking is noted on the upcoming appointment", async () => {
  const p = addPatient({ phone: PHONE });
  const a = addAppointment({ patient_id: p.id, slot_start: "2026-12-22T05:00:00.000Z" });
  const sent = await sendReport();
  expect(sent[0].text).toBe("Report received! Dr. Khyati will see it before your consultation (DKP-1001).");
  expect(a.has_report).toBe(true);
});

test("a report sent mid-intake is noted and the question is asked again", async () => {
  await tap("BTN_BOOK");
  const sent = await sendReport();
  expect(sent.map((s) => s.text)).toEqual(["Report received!", "Please type the patient's *full name*."]);
  expect(data()?.has_report).toBe(true);
});

test("typing instead of tapping a list re-shows the list", async () => {
  await tap("BTN_BOOK");
  await say("Asha Patel");
  await say("34");
  await say("female"); // typed gender is accepted
  await say("Headache");
  await say("skip");
  expect(step()).toBe("PICK_DATE");
  const sent = await say("tomorrow please");
  expect(sent[0].text).toMatch(/choose an option/);
  expect(sent[1].rows[0]).toBe("DATE:2026-12-19");
});

test("an error is logged with the patient and the patient gets an apology", async () => {
  await say("Hi");
  state.failNext = "getSession";
  const sent = await say("Hi");
  expect(sent[0].text).toMatch(/something went wrong/);
  expect(state.logs.at(-1)).toMatchObject({ event: "BOT_ERROR", patientId: patient().id });
});

// --- Phase 3 hooks ----------------------------------------------------------

test("paid after the slot was lost: Pick New Slot chooses a slot without using a reschedule", async () => {
  const p = addPatient({ phone: PHONE, full_name: "Asha Patel" });
  const a = addAppointment({ patient_id: p.id, slot_start: "2026-12-19T03:30:00.000Z", status: "EXPIRED" });

  let sent = await tap("BTN_RESCHEDULE"); // the "Pick New Slot" button has this id
  expect(sent[0].text).toContain("does not count as a reschedule");
  expect(data()).toMatchObject({ appointment_id: a.id, first_slot: true });
  await tap("DATE:2026-12-22");
  sent = await tap("SLOT:2026-12-22T05:00:00.000Z");

  expect(a).toMatchObject({ status: "CONFIRMED", reschedule_count: 0, slot_start: "2026-12-22T05:00:00.000Z" });
  expect(finished).toEqual([a.id]); // calendar event + booking confirmation, as after a payment
  expect(sent).toEqual([]);
});

test("template quick-reply buttons work by their text when no payload was set", async () => {
  const p = addPatient({ phone: PHONE });
  addAppointment({ patient_id: p.id, slot_start: "2026-12-22T05:00:00.000Z" });
  await send({ type: "button", text: "Reschedule", replyId: "Reschedule" });
  expect(step()).toBe("RESCHEDULE_PICK_DATE");
  await send({ type: "button", text: "Book Now", replyId: "Book Now" });
  expect(step()).toBe("ASK_NAME");
});
