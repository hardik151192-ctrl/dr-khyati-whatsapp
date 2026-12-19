import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BUTTONS, dateRows, timeRows } from "@/lib/botMenus";
import {
  getAvailableDates,
  getBusyTimes,
  getSlotsForDate,
  removeBusy,
  slotsForDay,
} from "@/lib/googleCalendar";
import { createPaymentLink, parsePaidLink, verifyRazorpaySignature } from "@/lib/razorpay";
import { dateKeyIST, formatTimeIST, fromDateKeyIST } from "@/lib/time";
import {
  parseIncomingMessages,
  sendButtons,
  sendList,
  sendTemplate,
  verifyWhatsAppSignature,
} from "@/lib/whatsapp";

vi.mock("google-auth-library", () => ({
  JWT: class {
    getAccessToken = async () => ({ token: "t" });
  },
}));

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  for (const name of [
    "WHATSAPP_APP_SECRET",
    "WHATSAPP_ACCESS_TOKEN",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "GOOGLE_PRIVATE_KEY",
  ])
    vi.stubEnv(name, "secret");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("GOOGLE_CALENDAR_ID", "dr@example.com");
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

test("webhook signatures: valid accepted; wrong, missing or malformed rejected", () => {
  const body = '{"name":"ख्याति"}';
  const hex = createHmac("sha256", "secret").update(body).digest("hex");
  expect(verifyWhatsAppSignature(body, `sha256=${hex}`)).toBe(true);
  expect(verifyRazorpaySignature(body, hex)).toBe(true);
  expect(verifyWhatsAppSignature(body + " ", `sha256=${hex}`)).toBe(false);
  expect(verifyWhatsAppSignature(body, null)).toBe(false);
  expect(verifyRazorpaySignature(body, "zz")).toBe(false);
});

test("incoming messages: text, buttons, lists and media; echoes and receipts skipped", () => {
  const change = (field: string, value: object) => ({
    field,
    value: { metadata: { phone_number_id: "111" }, ...value },
  });
  const m = (type: string, content: object) => ({ id: type, from: "919800000001", type, [type]: content });
  const parsed = parseIncomingMessages({
    entry: [
      {
        changes: [
          change("messages", {
            contacts: [{ wa_id: "919800000001", profile: { name: "Asha" } }],
            messages: [
              m("text", { body: "hi" }),
              m("interactive", { list_reply: { id: "slot_1", title: "10:00 AM" } }),
              m("button", { text: "Reschedule", payload: "RESCHEDULE" }),
              m("document", { filename: "report.pdf" }),
              m("reaction", { emoji: "👍" }),
            ],
          }),
          change("messages", { statuses: [{ id: "x", status: "read" }] }),
          change("smb_message_echoes", { message_echoes: [{ id: "y" }] }),
        ],
      },
    ],
  });
  expect(parsed.map((p) => [p.text, p.replyId, p.hasMedia])).toEqual([
    ["hi", null, false],
    ["10:00 AM", "slot_1", false],
    ["Reschedule", "RESCHEDULE", false],
    [null, null, true],
  ]);
  expect(parsed[0].profileName).toBe("Asha");
  expect(parseIncomingMessages(null)).toEqual([]);
});

test("the spec's button labels fit WhatsApp's 20-character limit; limits are enforced", async () => {
  reply({ messages: [{ id: "wamid.1" }] });
  await sendButtons("919800000001", "Book?", [
    { id: "yes", title: "Yes, Book Follow-Up" },
    { id: "no", title: "Not Now" },
  ]);
  expect(() => sendButtons("9", "x", [{ id: "a", title: "x".repeat(21) }])).toThrow(/1-20/);
  const rows = Array.from({ length: 11 }, (_, i) => ({ id: `${i}`, title: `${i}` }));
  expect(() => sendList("9", "x", "Pick", [{ title: "Mon", rows }])).toThrow(/1-10/);
});

test("templates carry parameters and the Reschedule button payload", async () => {
  reply({ messages: [{ id: "wamid.2" }] });
  await sendTemplate("919800000001", "booking_confirmed_dr_khyati", "en", ["Asha\nP"], ["RESCHEDULE"]);
  const { components } = sentBody().template;
  expect(components[0].parameters[0].text).toBe("Asha P");
  expect(components[1]).toMatchObject({ sub_type: "quick_reply", index: "0" });
});

test("a WhatsApp error surfaces Meta's code", async () => {
  reply({ error: { message: "Re-engagement", code: 131047 } }, 400);
  await expect(sendTemplate("9", "t", "en")).rejects.toMatchObject({ code: 131047, status: 400 });
});

test("payment links: paise, INR, expiry beyond Razorpay's 15-minute minimum", async () => {
  reply({ id: "plink_1", short_url: "https://rzp.io/x" });
  await createPaymentLink({ appointmentId: "a-1", bookingCode: "DKP-1001", amountInr: 500, description: "d", phone: "919800000001" });
  const body = sentBody();
  expect(body).toMatchObject({
    amount: 50000,
    currency: "INR",
    reference_id: "DKP-1001",
    notes: { appointment_id: "a-1" },
  });
  expect(body.expire_by - Date.now() / 1000).toBeGreaterThan(15 * 60 + 30);
});

test("only a complete payment_link.paid event is read as a payment", () => {
  const payload = {
    payment_link: { entity: { id: "plink_1", notes: { appointment_id: "a-1" } } },
    payment: { entity: { id: "pay_1", amount: 50000, currency: "INR" } },
  };
  expect(parsePaidLink({ event: "payment_link.paid", payload })).toEqual({
    appointmentId: "a-1",
    linkId: "plink_1",
    paymentId: "pay_1",
    amountInr: 500,
  });
  expect(parsePaidLink({ event: "payment_link.expired", payload })).toBeNull();
});

test("an unshared calendar is an error, not a free day", async () => {
  reply({ calendars: { "dr@example.com": { errors: [{ reason: "notFound" }], busy: [] } } });
  await expect(getBusyTimes(new Date(), new Date())).rejects.toThrow(/notFound/);
});

const rules = { workingDays: [1, 2, 3, 4, 5, 6], workStart: "10:00:00", workEnd: "11:00:00", slotMinutes: 15 };
// Saturday 19 Dec 2026, 10:05 AM IST: only 10:45 is left today (30-minute notice).
const saturdayMorning = new Date("2026-12-19T04:35:00Z");
const noBusy = () => ({ calendars: { "dr@example.com": { busy: [] } } });

test("IST date keys round-trip and reject impossible dates", () => {
  expect(dateKeyIST(new Date("2026-12-19T19:00:00Z"))).toBe("2026-12-20"); // 00:30 IST
  expect(fromDateKeyIST("2026-12-21")?.toISOString()).toBe("2026-12-20T18:30:00.000Z");
  expect(fromDateKeyIST("2026-02-30")).toBeNull();
  expect(fromDateKeyIST("21-12-2026")).toBeNull();
});

test("a day's slots: IST working hours, notice period, none on Sunday", () => {
  const today = slotsForDay(rules, fromDateKeyIST("2026-12-19")!, saturdayMorning);
  expect(today.map((s) => formatTimeIST(s.start))).toEqual(["10:45 AM"]);
  expect(slotsForDay(rules, fromDateKeyIST("2026-12-20")!, saturdayMorning)).toEqual([]);
  expect(slotsForDay(rules, fromDateKeyIST("2026-12-21")!, saturdayMorning)).toHaveLength(4);
});

test("date picker: 3 dates, View More continues after the last one, full days skipped", async () => {
  // Monday 21 Dec is fully booked in the database.
  const booked = [{ start: new Date("2026-12-21T04:30:00Z"), end: new Date("2026-12-21T05:30:00Z") }];
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(noBusy())));

  const first = await getAvailableDates(rules, booked, { now: saturdayMorning });
  expect(first.dates.map((d) => d.key)).toEqual(["2026-12-19", "2026-12-22", "2026-12-23"]);
  expect(first.dates[0]).toMatchObject({ label: expect.stringMatching(/Sat.*19 Dec/), freeSlots: 1 });
  expect(first.hasMore).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1); // one free/busy call for the whole window

  const more = await getAvailableDates(rules, booked, { now: saturdayMorning, after: "2026-12-23" });
  expect(more.dates.map((d) => d.key)).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
});

test("date picker stops at the booking horizon", async () => {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(noBusy())));
  const last = await getAvailableDates(rules, [], { now: saturdayMorning, after: "2027-02-15" });
  expect(last.dates.map((d) => d.key)).toEqual(["2027-02-16"]);
  expect(last.hasMore).toBe(false);
});

test("time picker: only free slots on the chosen date; past or bad dates give none", async () => {
  reply({
    calendars: {
      "dr@example.com": { busy: [{ start: "2026-12-21T04:40:00Z", end: "2026-12-21T05:00:00Z" }] },
    },
  });
  const free = await getSlotsForDate(rules, "2026-12-21", [], saturdayMorning);
  expect(free.map((s) => formatTimeIST(s.start))).toEqual(["10:30 AM", "10:45 AM"]);
  expect(await getSlotsForDate(rules, "2026-12-18", [], saturdayMorning)).toEqual([]);
  expect(await getSlotsForDate(rules, "nonsense", [], saturdayMorning)).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("busy times overlap check", () => {
  const slots = slotsForDay(rules, fromDateKeyIST("2026-12-21")!, saturdayMorning);
  const busy = [{ start: new Date("2026-12-21T04:40:00Z"), end: new Date("2026-12-21T05:00:00Z") }];
  expect(removeBusy(slots, busy).map((s) => formatTimeIST(s.start))).toEqual(["10:30 AM", "10:45 AM"]);
});

test("spec buttons and picker rows fit WhatsApp's limits", async () => {
  for (const b of Object.values(BUTTONS)) expect(b.title.length).toBeLessThanOrEqual(20);
  const rows = dateRows(
    [
      { key: "2026-12-19", label: "Sat, 19 Dec", freeSlots: 1 },
      { key: "2026-12-21", label: "Mon, 21 Dec", freeSlots: 32 },
      { key: "2026-12-22", label: "Tue, 22 Dec", freeSlots: 4 },
    ],
    true,
  );
  expect(rows.map((r) => r.id)).toEqual(["DATE:2026-12-19", "DATE:2026-12-21", "DATE:2026-12-22", "MORE_DATES"]);
  expect(rows[0].description).toBe("1 slot free (IST)");

  const day = slotsForDay({ ...rules, workEnd: "18:00" }, fromDateKeyIST("2026-12-21")!, saturdayMorning);
  const page0 = timeRows("2026-12-21", day);
  expect(page0).toHaveLength(10);
  expect(page0[0]).toEqual({ id: "SLOT:2026-12-21T04:30:00.000Z", title: "10:00 AM IST" });
  expect(page0[9].id).toBe("MORE_TIMES:2026-12-21:1");
  expect(timeRows("2026-12-21", day, 3).at(-1)?.title).toBe("5:45 PM IST"); // last page, no "More"

  reply({ messages: [{ id: "wamid.3" }] });
  await sendList("919800000001", "Pick a date", "Choose Date", [{ title: "Dates", rows }]);
  for (const r of page0) expect(r.title.length).toBeLessThanOrEqual(24);
});
