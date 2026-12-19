import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const pending: Promise<unknown>[] = [];
const recorded: unknown[] = [];
const afterCalls: unknown[] = [];
let recordResult: string | Error = "CONFIRMED";

vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => pending.push(fn()) }));
vi.mock("@/lib/jobs/payment", () => ({
  recordPayment: async (paid: unknown) => {
    recorded.push(paid);
    if (recordResult instanceof Error) throw recordResult;
    return recordResult;
  },
  afterPayment: async (result: string, paid: unknown) => void afterCalls.push([result, paid]),
}));
vi.mock("@/lib/jobs/reminders", () => ({ runReminderJobs: async () => ({ expired_holds: 3 }) }));
vi.mock("@/lib/supabase", () => ({ logEvent: async () => undefined }));

const razorpay = await import("@/app/api/webhooks/razorpay/route");
const cron = await import("@/app/api/cron/reminders/route");

beforeEach(() => {
  pending.length = recorded.length = afterCalls.length = 0;
  recordResult = "CONFIRMED";
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "rzp-secret");
  vi.stubEnv("CRON_SECRET", "cron-secret");
});
afterEach(() => vi.unstubAllEnvs());

const paidEvent = JSON.stringify({
  event: "payment_link.paid",
  payload: {
    payment_link: { entity: { id: "plink_1", notes: { appointment_id: "a-1", booking_code: "DKP-1001" } } },
    payment: { entity: { id: "pay_1", amount: 50000, currency: "INR" } },
  },
});
const sign = (body: string) => createHmac("sha256", "rzp-secret").update(body).digest("hex");
const webhook = (body: string, signature: string | null = sign(body)) =>
  razorpay.POST(
    new Request("https://clinic.example/api/webhooks/razorpay", {
      method: "POST",
      body,
      headers: signature ? { "x-razorpay-signature": signature } : {},
    }),
  );

test("Razorpay: a bad or missing signature gets 400", async () => {
  expect((await webhook(paidEvent, sign("other"))).status).toBe(400);
  expect((await webhook(paidEvent, null)).status).toBe(400);
  expect(recorded).toEqual([]);
});

test("Razorpay: payment recorded before answering, calendar and WhatsApp after", async () => {
  const response = await webhook(paidEvent);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ result: "CONFIRMED" });
  expect(recorded).toEqual([{ appointmentId: "a-1", linkId: "plink_1", paymentId: "pay_1", amountInr: 500 }]);
  await Promise.all(pending);
  expect(afterCalls).toHaveLength(1);
});

test("Razorpay: a repeated delivery is acknowledged and nothing is sent again", async () => {
  recordResult = "ALREADY_PROCESSED";
  expect((await webhook(paidEvent)).status).toBe(200);
  expect(pending).toHaveLength(0);
});

test("Razorpay: other events are acknowledged and ignored", async () => {
  const body = JSON.stringify({ event: "payment_link.expired", payload: {} });
  expect(await (await webhook(body)).json()).toEqual({ ignored: "payment_link.expired" });
  expect(recorded).toEqual([]);
});

test("Razorpay: a database error returns 500 so Razorpay retries", async () => {
  recordResult = new Error("db down");
  expect((await webhook(paidEvent)).status).toBe(500);
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "");
  expect((await webhook(paidEvent)).status).toBe(500);
});

test("cron: GET and POST need the exact bearer secret", async () => {
  const call = (method: string, auth?: string) =>
    cron[method as "GET" | "POST"](
      new Request("https://clinic.example/api/cron/reminders", { method, headers: auth ? { authorization: auth } : {} }),
    );
  expect((await call("GET")).status).toBe(401);
  expect((await call("GET", "Bearer wrong")).status).toBe(401);
  expect((await call("POST", "cron-secret")).status).toBe(401);
  const ok = await call("GET", "Bearer cron-secret");
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ expired_holds: 3 });
  expect((await call("POST", "Bearer cron-secret")).status).toBe(200);
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("GET", "Bearer ")).status).toBe(401);
});
