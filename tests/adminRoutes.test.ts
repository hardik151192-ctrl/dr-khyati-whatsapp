import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ----------------------------------------------------------------------

let admin: { email: string } | null = { email: "dr@example.com" };
let target: Record<string, unknown> | null = null;
let sendFails = false;
const sent: unknown[] = [];
const logs: string[] = [];
const marked: string[] = [];
let proxyUserEmail: string | null = null;

vi.mock("@/lib/supabase-auth", () => ({ getAdmin: async () => admin }));
let fees = { new_case_fee_inr: 500, followup_fee_inr: 300 };
const feeWrites: unknown[] = [];
vi.mock("@/lib/admin/data", () => ({
  getReminderTarget: async () => target,
  markReminderSent: async (id: string) => void marked.push(id),
  getBookingFees: async () => ({ ...fees }),
  updateBookingFees: async (next: typeof fees) => {
    const before = { ...fees };
    const changed = before.new_case_fee_inr !== next.new_case_fee_inr || before.followup_fee_inr !== next.followup_fee_inr;
    if (changed) {
      fees = { ...next };
      feeWrites.push(next);
    }
    return { before, after: { ...fees }, changed };
  },
}));
vi.mock("@/lib/jobs/notify", () => ({
  preCallReminder: async (r: unknown) => {
    if (sendFails) throw new Error("rejected");
    sent.push(r);
  },
}));
vi.mock("@/lib/supabase", () => ({ logEvent: async (type: string) => void logs.push(type) }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: proxyUserEmail ? { email: proxyUserEmail } : null } }) },
  }),
}));

const { POST } = await import("@/app/api/admin/retry-reminder/route");
const { proxy } = await import("@/proxy");
const feesRoute = await import("@/app/api/admin/booking-fees/route");

const ID = "11111111-2222-4333-8444-555555555555";
beforeEach(() => {
  admin = { email: "dr@example.com" };
  target = {
    id: ID,
    booking_code: "DKP-1001",
    status: "CONFIRMED",
    slot_start: "2026-12-21T05:00:00.000Z",
    patient: { id: "p1", phone: "919800000001", full_name: "Asha" },
  };
  sendFails = false;
  fees = { new_case_fee_inr: 500, followup_fee_inr: 300 };
  feeWrites.length = 0;
  sent.length = logs.length = marked.length = 0;
  proxyUserEmail = null;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
  vi.stubEnv("ADMIN_EMAIL", "Dr@Example.com");
});
afterEach(() => vi.unstubAllEnvs());

const retry = (body: unknown) =>
  POST(new Request("https://clinic.example/api/admin/retry-reminder", { method: "POST", body: JSON.stringify(body) }));

// --- Retry Reminder -------------------------------------------------------------

test("retry reminder: 401 unless signed in as the doctor", async () => {
  admin = null;
  expect((await retry({ appointment_id: ID })).status).toBe(401);
  expect(sent).toEqual([]);
});

test("retry reminder: sends appointment_ready_5min, marks it sent, logs MANUAL_REMINDER_RETRIED", async () => {
  const response = await retry({ appointment_id: ID });
  expect(response.status).toBe(200);
  expect(sent).toEqual([{ patientId: "p1", phone: "919800000001", fullName: "Asha", start: new Date("2026-12-21T05:00:00.000Z") }]);
  expect(marked).toEqual([ID]);
  expect(logs).toEqual(["MANUAL_REMINDER_RETRIED"]);
});

test("retry reminder: bad id 400, unknown 404, not confirmed 409, WhatsApp refusal 502", async () => {
  expect((await retry({ appointment_id: "x" })).status).toBe(400);
  target = null;
  expect((await retry({ appointment_id: ID })).status).toBe(404);
  target = { status: "COMPLETED" };
  expect((await retry({ appointment_id: ID })).status).toBe(409);
  target = { id: ID, booking_code: "DKP-1", status: "RESCHEDULED", slot_start: "2026-12-21T05:00:00Z", patient: { id: "p1", phone: "9", full_name: null } };
  sendFails = true;
  expect((await retry({ appointment_id: ID })).status).toBe(502);
  expect(logs).toEqual(["MANUAL_REMINDER_FAILED"]);
  expect(marked).toEqual([]);
});

// --- Proxy ------------------------------------------------------------------------

const visit = (path: string) => proxy(new NextRequest(`https://clinic.example${path}`));

test("proxy: signed-out visitors go to the login page; the API answers 401", async () => {
  const page = await visit("/admin");
  expect(page.status).toBe(307);
  expect(page.headers.get("location")).toBe("https://clinic.example/admin/login");
  expect((await visit("/api/admin/retry-reminder")).status).toBe(401);
  expect((await visit("/admin/login")).headers.get("location")).toBeNull();
});

test("proxy: another Supabase account is treated as signed out", async () => {
  proxyUserEmail = "someone@else.com";
  expect((await visit("/admin")).headers.get("location")).toBe("https://clinic.example/admin/login");
});

test("proxy: the doctor passes through, and the login page sends her to the dashboard", async () => {
  proxyUserEmail = "dr@example.com";
  expect((await visit("/admin")).headers.get("location")).toBeNull();
  expect((await visit("/api/admin/retry-reminder")).status).toBe(200);
  expect((await visit("/admin/login")).headers.get("location")).toBe("https://clinic.example/admin");
});

// --- Booking fees API -------------------------------------------------------------

const putFees = (body: unknown) =>
  feesRoute.PUT(
    new Request("https://clinic.example/api/admin/booking-fees", {
      method: "PUT",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

test("booking fees API: 401 unless signed in as the doctor", async () => {
  admin = null;
  expect((await feesRoute.GET()).status).toBe(401);
  expect((await putFees({ new_case_fee_inr: 900 })).status).toBe(401);
  expect(feeWrites).toEqual([]);
});

test("booking fees API: read, change one fee, change both", async () => {
  const got = await feesRoute.GET();
  expect(got.status).toBe(200);
  expect(await got.json()).toEqual({ new_case_fee_inr: 500, followup_fee_inr: 300, currency: "INR" });

  const one = await putFees({ followup_fee_inr: 350 });
  expect(one.status).toBe(200);
  expect(await one.json()).toEqual({
    new_case_fee_inr: 500,
    followup_fee_inr: 350,
    currency: "INR",
    changed: true,
    previous: { new_case_fee_inr: 500, followup_fee_inr: 300 },
  });

  const both = await putFees({ new_case_fee_inr: 700, followup_fee_inr: "400" });
  expect(await both.json()).toMatchObject({ new_case_fee_inr: 700, followup_fee_inr: 400, changed: true });

  const same = await putFees({ new_case_fee_inr: 700 });
  expect(await same.json()).toMatchObject({ changed: false });
  expect(feeWrites).toHaveLength(2);
  expect(feesRoute.PATCH).toBe(feesRoute.PUT);
});

test("booking fees API: rejects bad amounts without saving", async () => {
  for (const body of [{}, { new_case_fee_inr: 0 }, { followup_fee_inr: 99.5 }, { new_case_fee_inr: "₹500" }, [500], "not json"]) {
    const res = await putFees(body);
    expect(res.status, JSON.stringify(body)).toBe(400);
    expect((await res.json()).error).toBeTruthy();
  }
  expect(feeWrites).toEqual([]);
});

test("proxy guards the booking fees API", async () => {
  const res = await proxy(new NextRequest("https://clinic.example/api/admin/booking-fees", { method: "PUT" }));
  expect(res.status).toBe(401);
});
