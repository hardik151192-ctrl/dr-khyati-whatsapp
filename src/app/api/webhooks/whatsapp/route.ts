import { after } from "next/server";
import { handleMessage } from "@/lib/bot/router";
import { claimWebhookEvent, logEvent } from "@/lib/supabase";
import { parseIncomingMessages, verifyWebhookChallenge, verifyWhatsAppSignature } from "@/lib/whatsapp";

// Calendar, database and Razorpay calls run after the 200 is sent; allow them time.
export const maxDuration = 60;

/** Meta's one-time webhook verification. */
export function GET(request: Request): Response {
  const challenge = verifyWebhookChallenge(new URL(request.url).searchParams);
  return challenge === null
    ? new Response("Forbidden", { status: 403 })
    : new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

/**
 * Incoming messages. Meta retries anything that is not answered with 200 within
 * a few seconds, so this checks the signature, answers 200 at once and replies
 * to the patient afterwards (next/server `after`). Status updates are ignored.
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();

  if (process.env.WHATSAPP_APP_SECRET?.trim()) {
    if (!verifyWhatsAppSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
      // Not from Meta: refuse it. Meta itself never sees this.
      return new Response("Invalid signature", { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    console.error("WHATSAPP_APP_SECRET is not set; refusing unsigned webhook");
    return new Response("Server not configured", { status: 500 });
  } else {
    console.warn("WHATSAPP_APP_SECRET is not set: skipping signature check (local development only)");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return ok(); // nothing usable; a retry would not help
  }

  const messages = parseIncomingMessages(body);
  if (messages.length) {
    after(async () => {
      for (const msg of messages) {
        try {
          // Meta redelivers; each message id is handled once.
          if (!(await claimWebhookEvent("whatsapp", msg.id))) continue;
        } catch (error) {
          console.error("Could not de-duplicate WhatsApp message", msg.id, error);
          await logEvent("WEBHOOK_ERROR", { message_id: msg.id, error: String(error) });
          continue;
        }
        await handleMessage(msg);
      }
    });
  }
  return ok();
}

const ok = () => new Response("EVENT_RECEIVED", { status: 200 });
