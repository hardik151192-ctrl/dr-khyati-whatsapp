import "server-only";
import { env } from "./env";
import { isValidHmac } from "./signature";

/**
 * Razorpay rejects an expiry less than 15 minutes ahead, so exactly 15 fails once
 * the request takes any time to arrive. The slot hold stays at 15 minutes;
 * confirm_payment() deals with anyone who pays in the extra minute.
 */
const LINK_EXPIRY_SECONDS = 16 * 60;

async function call<T>(path: string, body: unknown): Promise<T> {
  const auth = Buffer.from(`${env("RAZORPAY_KEY_ID")}:${env("RAZORPAY_KEY_SECRET")}`).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const reason = result?.error?.description ?? "unexpected response";
    throw new Error(`Razorpay request failed (${response.status}): ${reason}`);
  }
  return result as T;
}

export async function createPaymentLink(input: {
  appointmentId: string;
  bookingCode: string; // DKP-1001: shown in the Razorpay dashboard as the reference
  amountInr: number;
  description: string;
  phone: string; // 919876543210
  name?: string | null;
}): Promise<{ id: string; shortUrl: string }> {
  if (!Number.isInteger(input.amountInr) || input.amountInr < 1) {
    throw new Error(`Invalid amount: ${input.amountInr}`);
  }
  const link = await call<{ id: string; short_url: string }>("/payment_links", {
    amount: input.amountInr * 100, // paise
    currency: "INR",
    accept_partial: false,
    expire_by: Math.floor(Date.now() / 1000) + LINK_EXPIRY_SECONDS,
    reference_id: input.bookingCode,
    description: input.description,
    customer: { contact: `+${input.phone}`, ...(input.name ? { name: input.name } : {}) },
    notify: { sms: false, email: false }, // the bot sends the link itself
    reminder_enable: false,
    notes: { appointment_id: input.appointmentId, booking_code: input.bookingCode },
  });
  return { id: link.id, shortUrl: link.short_url };
}

/** Closes an unpaid link, e.g. when the patient switches to another slot. */
export async function cancelPaymentLink(linkId: string): Promise<void> {
  await call(`/payment_links/${encodeURIComponent(linkId)}/cancel`, {});
}

/** Checks X-Razorpay-Signature against the raw request body. */
export function verifyRazorpaySignature(rawBody: string, header: string | null): boolean {
  return !!header && isValidHmac(rawBody, header, env("RAZORPAY_WEBHOOK_SECRET"));
}

export type PaidLink = {
  appointmentId: string;
  linkId: string;
  paymentId: string;
  amountInr: number;
};

/** Reads a payment_link.paid webhook. Null for any other event or another product's link. */
export function parsePaidLink(body: unknown): PaidLink | null {
  const event = body as {
    event?: string;
    payload?: {
      payment_link?: { entity?: { id?: string; notes?: { appointment_id?: string } } };
      payment?: { entity?: { id?: string; amount?: number; currency?: string } };
    };
  } | null;
  if (event?.event !== "payment_link.paid") return null;
  const link = event.payload?.payment_link?.entity;
  const payment = event.payload?.payment?.entity;
  const appointmentId = link?.notes?.appointment_id;
  if (!link?.id || !appointmentId || !payment?.id || !payment.amount) return null;
  if (payment.currency !== "INR") return null;
  return { appointmentId, linkId: link.id, paymentId: payment.id, amountInr: payment.amount / 100 };
}
