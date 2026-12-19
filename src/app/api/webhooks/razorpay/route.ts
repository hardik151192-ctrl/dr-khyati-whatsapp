import { after } from "next/server";
import { afterPayment, recordPayment } from "@/lib/jobs/payment";
import { parsePaidLink, verifyRazorpaySignature } from "@/lib/razorpay";
import { logEvent } from "@/lib/supabase";

// The calendar event and WhatsApp confirmation run after the response.
export const maxDuration = 60;

/**
 * Razorpay payment webhook. Subscribe it to `payment_link.paid`.
 *
 * The payment is written to the database before answering, so a database
 * error returns 500 and Razorpay retries. Calendar and WhatsApp run after the
 * answer; their failures are logged as POST_PAYMENT_ERROR. A repeated delivery
 * returns ALREADY_PROCESSED and sends nothing twice.
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();

  if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
    console.error("RAZORPAY_WEBHOOK_SECRET is not set");
    return new Response("Server not configured", { status: 500 });
  }
  if (!verifyRazorpaySignature(rawBody, request.headers.get("x-razorpay-signature"))) {
    return new Response("Invalid signature", { status: 400 });
  }

  let body: { event?: string } | null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (body?.event !== "payment_link.paid") return Response.json({ ignored: body?.event ?? null });

  const paid = parsePaidLink(body);
  if (!paid) {
    // Signed by Razorpay but not one of our links (no appointment_id note), or not INR.
    await logEvent("PAYMENT_WEBHOOK_IGNORED", { reason: "not a booking payment link" });
    return Response.json({ ignored: "payment_link.paid" });
  }

  let result;
  try {
    result = await recordPayment(paid);
  } catch (error) {
    console.error("Could not record payment", paid, error);
    await logEvent("PAYMENT_RECORD_FAILED", { ...paid, error: String(error) }).catch(() => undefined);
    return new Response("Could not record payment", { status: 500 });
  }

  if (result === "CONFIRMED" || result === "NEEDS_NEW_SLOT") {
    after(() => afterPayment(result, paid));
  }
  return Response.json({ result });
}
