import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, expect, test } from "vitest";

const schema = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
let pg: PGlite;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(schema);
}, 60_000);

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await pg.query<{ v: T }>(sql, params);
  return rows[0]?.v;
}
const patient = (phone: string) =>
  one<string>("insert into patients (phone, full_name) values ($1, 'Test') returning id as v", [phone]);
/** Holds a 15-minute slot starting `hours` from now. */
const hold = (patientId: string, hours: number, caseId: string | null = null) =>
  one<string | null>(
    `select hold_slot($1, $2, $3, date_trunc('hour', now()) + $4 * interval '1 hour',
       date_trunc('hour', now()) + $4 * interval '1 hour' + interval '15 min', 'cough', false, 500) as v`,
    [patientId, caseId, caseId ? "FOLLOW_UP" : "NEW_CASE", hours],
  );
const pay = (id: string | null, paymentId: string) =>
  one<string>("select confirm_payment($1, $2) as v", [id, paymentId]);
const move = (id: string | null, hours: number) =>
  one<string>(
    `select reschedule_appointment($1, date_trunc('hour', now()) + $2 * interval '1 hour',
       date_trunc('hour', now()) + $2 * interval '1 hour' + interval '15 min') as v`,
    [id, hours],
  );
const status = (id: string | null) =>
  one<string>("select status as v from appointments where id = $1", [id]);
const age = (id: string | null) =>
  pg.query("update appointments set created_at = now() - interval '16 min' where id = $1", [id]);

test("a held slot cannot be booked by someone else until the hold lapses", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  const first = await hold(a, 24);
  expect(await hold(b, 24)).toBeNull();
  await age(first);
  expect(await hold(b, 24)).toBeTruthy();
  expect(await status(first)).toBe("EXPIRED");
});

test("choosing another slot releases the patient's first hold, but only if it succeeds", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  const first = await hold(a, 24);
  await hold(b, 25);
  expect(await hold(a, 25)).toBeNull();
  expect(await status(first)).toBe("PENDING_PAYMENT");
  expect(await hold(a, 26)).toBeTruthy();
  expect(await status(first)).toBe("EXPIRED");
});

test("payment confirms, opens a numbered case, and is safe to repeat", async () => {
  const a = await patient("919800000001");
  const appt = await hold(a, 24);
  expect(await pay(appt, "pay_1")).toBe("CONFIRMED");
  expect(await pay(appt, "pay_1")).toBe("ALREADY_PROCESSED");
  expect(await one("select case_number as v from cases")).toMatch(/^DKP-\d{4}-0001$/);
  expect(await one("select count(*)::int as v from cases")).toBe(1);
  expect(await one("select lead_status as v from patients")).toBe("BOOKED");
});

test("a follow-up reuses its case; an expired case is replaced", async () => {
  const a = await patient("919800000001");
  await pay(await hold(a, 24), "pay_1");
  const caseId = await one<string>("select id as v from cases");
  expect(await pay(await hold(a, 48, caseId), "pay_2")).toBe("CONFIRMED");
  expect(await one("select count(*)::int as v from cases")).toBe(1);

  await pg.exec("update cases set expires_at = now() - interval '1 day'");
  await pay(await hold(a, 72), "pay_3");
  expect(await one("select string_agg(status, ',' order by case_number) as v from cases")).toBe(
    "EXPIRED,ACTIVE",
  );
});

test("a late payment for a lost slot keeps the money on record and can pick a new slot", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  const late = await hold(a, 24);
  await age(late);
  await pay(await hold(b, 24), "pay_b");
  expect(await pay(late, "pay_a")).toBe("NEEDS_NEW_SLOT");
  expect(await one("select razorpay_payment_id as v from appointments where id = $1", [late])).toBe("pay_a");
  expect(await move(late, 25)).toBe("OK");
  expect(await status(late)).toBe("CONFIRMED");
  expect(await one("select reschedule_count as v from appointments where id = $1", [late])).toBe(0);
});

test("two reschedules, then blocked", async () => {
  const appt = await hold(await patient("919800000001"), 24);
  expect(await move(appt, 25)).toBe("NOT_ALLOWED"); // unpaid
  await pay(appt, "pay_1");
  expect(await move(appt, 25)).toBe("OK");
  expect(await move(appt, 26)).toBe("OK");
  expect(await move(appt, 27)).toBe("LIMIT_REACHED");
});

test("no reschedule within 2 hours, or onto a taken slot", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  const soon = await hold(a, 1);
  await pay(soon, "pay_1");
  expect(await move(soon, 24)).toBe("TOO_LATE");
  const later = await hold(b, 24);
  await pay(later, "pay_2");
  await hold(a, 25);
  expect(await move(later, 25)).toBe("SLOT_TAKEN");
});

test("every hold gets the next DKP booking code, starting at DKP-1001", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  const first = await hold(a, 24);
  const second = await hold(b, 25);
  const code = (id: string | null) =>
    one<string>("select booking_code as v from appointments where id = $1", [id]);
  expect(await code(first)).toBe("DKP-1001");
  expect(await code(second)).toBe("DKP-1002");
});

test("any number that messages becomes a lead once, logged on its timeline", async () => {
  const capture = () =>
    pg.query<{ patient_id: string; is_new: boolean }>("select * from capture_lead('919800000009', 'Asha')");
  const first = (await capture()).rows[0];
  const again = (await capture()).rows[0];
  expect(first.is_new).toBe(true);
  expect(again).toEqual({ patient_id: first.patient_id, is_new: false });
  expect(await one("select lead_status as v from patients")).toBe("NEW_LEAD");
  expect(await one("select last_message_at is not null as v from patients")).toBe(true);
  expect(
    await one("select string_agg(event_type, ',') as v from audit_logs where patient_id = $1", [first.patient_id]),
  ).toBe("LEAD_CAPTURED");
});

test("active_case: a case under a year old means follow-up; an older one expires", async () => {
  const a = await patient("919800000001");
  expect(await one("select active_case($1) as v", [a])).toBeNull(); // new patient
  await pay(await hold(a, 24), "pay_1");
  const caseId = await one<string>("select id as v from cases");
  expect(await one("select active_case($1) as v", [a])).toBe(caseId);
  // Opened 366 days ago, so its 365 days are up.
  await pg.exec("update cases set opened_at = now() - interval '366 days', expires_at = now() - interval '1 day'");
  expect(await one("select active_case($1) as v", [a])).toBeNull();
  expect(await one("select status as v from cases")).toBe("EXPIRED");
});

test("the patient timeline records payment amount, booking code and reschedule count", async () => {
  const a = await patient("919800000001");
  const appt = await hold(a, 24);
  await pay(appt, "pay_1");
  await move(appt, 25);
  const { rows } = await pg.query<{ event_type: string; payload: Record<string, unknown> }>(
    "select event_type, payload from audit_logs where patient_id = $1 order by id",
    [a],
  );
  expect(rows.map((r) => r.event_type)).toEqual(["PAYMENT_CONFIRMED", "APPOINTMENT_RESCHEDULED"]);
  expect(rows[0].payload).toMatchObject({ amount_inr: 500, booking_code: "DKP-1001" });
  expect(rows[1].payload).toMatchObject({ reschedule_count: 1 });
});

test("doctor notes and follow-up date are stored on the patient", async () => {
  const a = await patient("919800000001");
  await pg.query("update patients set doctor_notes = 'BP check', follow_up_date = '2027-01-15' where id = $1", [a]);
  expect(await one("select follow_up_date::text as v from patients")).toBe("2027-01-15");
});

test("an expired hold is logged and the lead becomes DROPPED_OFF, unless still booked", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  await pay(await hold(b, 48), "pay_b"); // b has a confirmed appointment
  const holdA = await hold(a, 24);
  const holdB = await hold(b, 25);
  await age(holdA);
  await age(holdB);
  expect(await one("select expire_stale_holds() as v")).toBe(2);
  expect(await one("select lead_status as v from patients where id = $1", [a])).toBe("DROPPED_OFF");
  expect(await one("select lead_status as v from patients where id = $1", [b])).toBe("BOOKED");
  expect(
    await one("select count(*)::int as v from audit_logs where event_type = 'SLOT_HOLD_EXPIRED' and patient_id = $1", [a]),
  ).toBe(1);
  expect(await one("select expire_stale_holds() as v")).toBe(0);
});

test("pre-call reminders: only confirmed slots 2-5 minutes away, each claimed once", async () => {
  const [a, b, c] = [await patient("919800000001"), await patient("919800000002"), await patient("919800000003")];
  const at = (id: string, minutes: number, status = "CONFIRMED") =>
    pg.query(
      `insert into appointments (patient_id, visit_type, slot_start, slot_end, amount_inr, status)
       values ($1, 'NEW_CASE', now() + $2 * interval '1 minute', now() + ($2 + 1) * interval '1 minute', 500, $3)`,
      [id, minutes, status],
    );
  await at(a, 3);
  await at(b, 10); // too early
  await at(c, 4, "PENDING_PAYMENT"); // unpaid
  const { rows } = await pg.query<{ phone: string; booking_code: string }>("select * from claim_due_reminders()");
  expect(rows.map((r) => r.phone)).toEqual(["919800000001"]);
  expect(rows[0].booking_code).toMatch(/^DKP-\d+$/);
  expect((await pg.query("select * from claim_due_reminders()")).rows).toEqual([]);
});

test("nudges: first after 2 hours, second 24 hours later by template, never a third", async () => {
  const lead = await patient("919800000001");
  const set = (sql: string) => pg.query(`update patients set ${sql} where id = $1`, [lead]);
  const claim = async () =>
    (await pg.query<{ nudge_number: number }>("select * from claim_due_nudges()")).rows.map((r) => r.nudge_number);

  await set("last_message_at = now() - interval '1 hour'");
  expect(await claim()).toEqual([]); // still mid-conversation
  await set("last_message_at = now() - interval '3 hours'");
  expect(await claim()).toEqual([1]);
  expect(await claim()).toEqual([]); // not again straight away
  await set("last_nudge_at = now() - interval '25 hours', last_message_at = now() - interval '28 hours'");
  expect(await claim()).toEqual([2]);
  await set("last_nudge_at = now() - interval '25 hours'");
  expect(await claim()).toEqual([]); // stops after 2
  expect(await one("select nudge_count as v from patients")).toBe(2);
});

test("nudges skip late, booked, muted and upcoming-appointment patients", async () => {
  const [late, booked, muted, upcoming] = await Promise.all(
    ["919800000001", "919800000002", "919800000003", "919800000004"].map(patient),
  );
  await pg.query("update patients set last_message_at = now() - interval '3 hours'");
  await pg.query("update patients set last_message_at = now() - interval '30 hours' where id = $1", [late]);
  await pg.query("update patients set lead_status = 'BOOKED' where id = $1", [booked]);
  await pg.query("update patients set bot_muted = true where id = $1", [muted]);
  await pay(await hold(upcoming, 24), "pay_1");
  await pg.query("update patients set lead_status = 'DROPPED_OFF' where id = $1", [upcoming]);
  expect((await pg.query("select * from claim_due_nudges()")).rows).toEqual([]);
});

test("dashboard KPIs use IST day and month boundaries", async () => {
  const [a, b] = [await patient("919800000001"), await patient("919800000002")];
  await pg.query("update patients set lead_status = 'BOOKED' where id = $1", [b]);
  const appt = (id: string, slotUtc: string, status: string, paid: boolean, createdUtc = slotUtc) =>
    pg.query(
      `insert into appointments (patient_id, visit_type, slot_start, slot_end, amount_inr, status, razorpay_payment_id, created_at)
       values ($1, 'NEW_CASE', $2, $2::timestamptz + interval '15 min', 500, $3, $4, $5)`,
      [id, slotUtc, status, paid ? `pay_${slotUtc}` : null, createdUtc],
    );
  // "Now" is Tue 1 Dec 2026, 00:30 IST = 30 Nov 19:00 UTC.
  const now = "2026-11-30T19:00:00Z";
  await appt(a, "2026-12-01T04:30:00Z", "CONFIRMED", true, "2026-11-30T18:45:00Z"); // today 10:00 IST, paid 00:15 IST
  await appt(b, "2026-12-01T05:30:00Z", "RESCHEDULED", true, "2026-11-30T18:20:00Z"); // paid 23:50 IST 30 Nov
  await appt(a, "2026-11-30T17:30:00Z", "COMPLETED", true, "2026-11-30T10:00:00Z"); // 23:00 IST yesterday
  await appt(b, "2026-12-01T08:30:00Z", "PENDING_PAYMENT", false, "2026-11-30T18:55:00Z");
  const { rows } = await pg.query("select * from admin_kpis($1)", [now]);
  expect(rows[0]).toEqual({ todays_calls: 2, monthly_bookings: 2, monthly_revenue_inr: 500, unbooked_leads: 1 });
});

test("browser roles can neither read tables nor call functions", async () => {
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    await expect(pg.query("select * from patients")).rejects.toThrow(/permission denied/);
    await expect(pg.query("select expire_stale_holds()")).rejects.toThrow(/permission denied/);
    await expect(pg.query("select capture_lead('919800000001')")).rejects.toThrow(/permission denied/);
    await expect(pg.query("select claim_due_nudges()")).rejects.toThrow(/permission denied/);
    await expect(pg.query("select * from admin_kpis()")).rejects.toThrow(/permission denied/);
    await pg.exec("reset role");
  }
});

test("the server role can run a whole booking", async () => {
  await pg.exec("set role service_role");
  const captured = await pg.query<{ patient_id: string }>("select * from capture_lead('919800000001')");
  const patientId = captured.rows[0].patient_id;
  expect(await one("select active_case($1) as v", [patientId])).toBeNull();
  const appt = await hold(patientId, 24);
  expect(await pay(appt, "pay_1")).toBe("CONFIRMED");
  expect(await move(appt, 25)).toBe("OK");
});
