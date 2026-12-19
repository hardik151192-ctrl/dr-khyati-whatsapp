import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const pending: Promise<unknown>[] = [];
const handled: string[] = [];
const claimed = new Set<string>();

vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => pending.push(fn()) }));
vi.mock("@/lib/bot/router", () => ({
  handleMessage: async (msg: { id: string; text: string }) => handled.push(`${msg.id}:${msg.text}`),
}));
vi.mock("@/lib/supabase", () => ({
  claimWebhookEvent: async (_source: string, id: string) => (claimed.has(id) ? false : claimed.add(id) && true),
  logEvent: async () => undefined,
}));

const { GET, POST } = await import("@/app/api/webhooks/whatsapp/route");

beforeEach(() => {
  pending.length = 0;
  handled.length = 0;
  claimed.clear();
  vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "verify-me");
  vi.stubEnv("WHATSAPP_APP_SECRET", "app-secret");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
});
afterEach(() => vi.unstubAllEnvs());

const url = "https://clinic.example/api/webhooks/whatsapp";
const sign = (body: string) => "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");
const webhook = (value: object) =>
  JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, ...value } }] }] });
const textMessage = (id: string, body: string) =>
  webhook({ messages: [{ id, from: "919800000001", type: "text", text: { body } }] });
const post = (body: string, signature: string | null = sign(body)) =>
  POST(new Request(url, { method: "POST", body, headers: signature ? { "x-hub-signature-256": signature } : {} }));

test("GET: echoes the challenge for the right token, 403 otherwise", async () => {
  const ok = GET(new Request(`${url}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`));
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe("12345");
  expect(GET(new Request(`${url}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status).toBe(403);
  expect(GET(new Request(`${url}?hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=1`)).status).toBe(403);
});

test("POST: a bad or missing signature is refused and nothing is processed", async () => {
  const body = textMessage("wamid.1", "Hi");
  expect((await post(body, sign("other"))).status).toBe(401);
  expect((await post(body, null)).status).toBe(401);
  expect(pending).toHaveLength(0);
});

test("POST: 200 at once, messages handled afterwards, redeliveries skipped", async () => {
  const body = textMessage("wamid.1", "Hi");
  const response = await post(body);
  expect(response.status).toBe(200);
  await Promise.all(pending);
  expect(handled).toEqual(["wamid.1:Hi"]);

  await post(body); // Meta redelivers the same message
  await Promise.all(pending);
  expect(handled).toEqual(["wamid.1:Hi"]);
});

test("POST: status updates and junk get 200 and no processing", async () => {
  expect((await post(webhook({ statuses: [{ id: "x", status: "read" }] }))).status).toBe(200);
  expect((await post("not json")).status).toBe(200);
  expect(pending).toHaveLength(0);
});

test("POST: without an app secret, unsigned requests pass only outside production", async () => {
  vi.stubEnv("WHATSAPP_APP_SECRET", "");
  vi.stubEnv("NODE_ENV", "development");
  expect((await post(textMessage("wamid.2", "Hi"), null)).status).toBe(200);
  vi.stubEnv("NODE_ENV", "production");
  expect((await post(textMessage("wamid.3", "Hi"), null)).status).toBe(500);
});
