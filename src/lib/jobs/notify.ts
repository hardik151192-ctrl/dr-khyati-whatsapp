import "server-only";
import { BUTTONS } from "../botMenus";
import { TEMPLATE_LANGUAGE, TEMPLATES } from "../templates";
import { formatDateIST, formatTimeIST } from "../time";
import { sendButtons, sendTemplate } from "../whatsapp";
import { logEvent } from "./store";

/**
 * Messages sent without the patient asking: after payment and from the cron.
 * Wording of templates lives in WhatsApp Manager; the fallbacks are here.
 */

const slotLabel = (start: Date) => `${formatDateIST(start)}, ${formatTimeIST(start)} IST`;
/** Templates reject empty parameters, and a lead may not have given a name yet. */
const nameOf = (fullName: string | null) => fullName?.trim() || "there";

/**
 * Tries the template; if Meta refuses it (not approved yet, wrong parameters),
 * logs TEMPLATE_SEND_FAILED and sends `fallback` instead, which only works
 * inside the 24-hour window. Throws only if both fail.
 */
async function templateOr(
  patientId: string,
  template: string,
  send: () => Promise<string>,
  fallback?: () => Promise<string>,
): Promise<void> {
  try {
    await send();
  } catch (error) {
    await logEvent("TEMPLATE_SEND_FAILED", { template, error: String(error) }, { patientId });
    if (!fallback) throw error;
    await fallback();
  }
}

export async function bookingConfirmed(b: {
  patientId: string;
  phone: string;
  fullName: string | null;
  bookingCode: string;
  caseNumber: string | null;
  start: Date;
}): Promise<void> {
  const params = [nameOf(b.fullName), b.bookingCode, b.caseNumber ?? "-", slotLabel(b.start)];
  await templateOr(
    b.patientId,
    TEMPLATES.bookingConfirmed,
    () => sendTemplate(b.phone, TEMPLATES.bookingConfirmed, TEMPLATE_LANGUAGE, params, [BUTTONS.reschedule.id]),
    () =>
      sendButtons(
        b.phone,
        `✅ *Booking confirmed*, ${params[0]}!\n\n` +
          `Booking ID: *${b.bookingCode}*\n` +
          `Case ID: ${params[2]}\n` +
          `Date & Time: *${params[3]}*\n\n` +
          "Dr. Khyati Patel will call you on *WhatsApp Video* at this time. " +
          "You can send any medical report here before the call.",
        [BUTTONS.reschedule],
      ),
  );
}

/** Paid after the hold lapsed and someone else took the slot: ask for a new one. */
export async function needsNewSlot(b: { phone: string; bookingCode: string; amountInr: number }): Promise<void> {
  await sendButtons(
    b.phone,
    `We received your payment of *₹${b.amountInr}* (Booking ID *${b.bookingCode}*), ` +
      "but your selected time was released before the payment arrived and has since been booked.\n\n" +
      "Please tap *Pick New Slot* to choose another time. This does not count as a reschedule.",
    [BUTTONS.pickNewSlot],
  );
}

export async function preCallReminder(r: { patientId: string; phone: string; fullName: string | null; start: Date }) {
  await sendTemplate(r.phone, TEMPLATES.ready5min, TEMPLATE_LANGUAGE, [
    nameOf(r.fullName),
    `${formatTimeIST(r.start)} IST`,
  ]);
}

/** Nudge 1 is inside the 24-hour window, so a normal interactive message is allowed. */
export async function healthNudge1(n: { phone: string; fullName: string | null }) {
  await sendButtons(
    n.phone,
    `Hi ${nameOf(n.fullName)} 🙏 You were just a few steps away from booking your ` +
      "*WhatsApp Video Consultation* with Dr. Khyati Patel.\n\n" +
      "Your health matters. Would you like to finish booking now? It takes about a minute.",
    [BUTTONS.bookNow, BUTTONS.maybeLater],
  );
}

/** Nudge 2 is outside the 24-hour window: approved template only. */
export async function healthNudge2(n: { phone: string; fullName: string | null }) {
  await sendTemplate(n.phone, TEMPLATES.healthNudge, TEMPLATE_LANGUAGE, [nameOf(n.fullName)]);
}
