import "server-only";
import { REVIEW_BUTTONS } from "../botMenus";
import { getSlotsForDate } from "../googleCalendar";
import { cancelPaymentLink, createPaymentLink } from "../razorpay";
import { dateKeyIST } from "../time";
import { sendButtons, sendText } from "../whatsapp";
import { MSG, visitLabel } from "./messages";
import { bookedFor, rulesOf, showTimes } from "./picker";
import * as store from "./store";
import type { Context, TempData } from "./types";

/** Business rule 8: the summary card with Confirm & Pay / Edit Details. */
export async function showReview(ctx: Context, data: TempData): Promise<void> {
  const followUp = data.visit_type === "FOLLOW_UP";
  const card = MSG.review({
    name: (followUp ? ctx.patient.full_name : data.full_name) ?? "-",
    age: followUp ? ctx.patient.age : data.age,
    gender: followUp ? ctx.patient.gender : data.gender,
    visitType: data.visit_type!,
    start: new Date(data.slot_start!),
    hasReport: !!data.has_report,
    fee: data.amount_inr!,
  });
  await sendButtons(ctx.phone, card, REVIEW_BUTTONS);
}

/**
 * BTN_CONFIRM_PAY, business rule 9: re-check the slot, save the patient's
 * details, hold the slot for 15 minutes (hold_slot assigns the DKP booking
 * code), create the Razorpay link and send it.
 */
export async function confirmAndPay(ctx: Context): Promise<void> {
  const data = ctx.session!.data;
  if (!(await store.claimStep(ctx.phone, "REVIEW_BOOKING"))) return; // a double tap is already on it

  try {
    const start = new Date(data.slot_start!);
    const end = new Date(data.slot_end!);
    const dateKey = dateKeyIST(start);

    // Someone else may have taken it while the patient read the card.
    const booked = await bookedFor(ctx, "BOOK");
    const stillFree = (await getSlotsForDate(rulesOf(ctx.settings), dateKey, booked, ctx.now)).some(
      (s) => s.start.getTime() === start.getTime(),
    );
    if (!stillFree) return slotGone(ctx, data, dateKey);

    if (data.visit_type === "NEW_CASE") {
      await store.updatePatient(ctx.patient.id, { full_name: data.full_name, age: data.age, gender: data.gender });
    }

    const oldLinks = await store.getPendingLinkIds(ctx.patient.id);
    const hold = await store.holdSlot({
      patientId: ctx.patient.id,
      caseId: data.visit_type === "FOLLOW_UP" ? (data.case_id ?? null) : null,
      visitType: data.visit_type!,
      start: start.toISOString(),
      end: end.toISOString(),
      symptoms: data.symptoms ?? "",
      hasReport: !!data.has_report,
      amountInr: data.amount_inr!,
    });
    if (!hold) return slotGone(ctx, data, dateKey); // lost the race at the database

    const name = data.full_name ?? ctx.patient.full_name;
    let link: { id: string; shortUrl: string };
    try {
      link = await createPaymentLink({
        appointmentId: hold.id,
        bookingCode: hold.bookingCode,
        amountInr: data.amount_inr!,
        description: `Dr. Khyati Patel - ${visitLabel(data.visit_type!)} WhatsApp Video Consultation (${hold.bookingCode})`,
        phone: ctx.phone,
        name,
      });
    } catch (error) {
      await store.expireHold(hold.id);
      await store.logEvent(
        "PAYMENT_LINK_FAILED",
        { booking_code: hold.bookingCode, error: String(error) },
        { patientId: ctx.patient.id, entityId: hold.id },
      );
      await store.saveSession(ctx.phone, "REVIEW_BOOKING", data);
      await sendText(ctx.phone, MSG.paymentLinkFailed);
      return showReview(ctx, data);
    }

    await store.setPaymentLink(hold.id, link.id);
    // hold_slot released the patient's earlier unpaid hold; close its link too.
    for (const old of oldLinks) {
      await cancelPaymentLink(old).catch((error) =>
        store.logEvent("PAYMENT_LINK_CANCEL_FAILED", { link_id: old, error: String(error) }, { patientId: ctx.patient.id }),
      );
    }
    await store.logEvent(
      "PAYMENT_LINK_SENT",
      {
        booking_code: hold.bookingCode,
        amount_inr: data.amount_inr!,
        visit_type: data.visit_type!,
        slot_start: start.toISOString(),
        link_id: link.id,
      },
      { patientId: ctx.patient.id, entityId: hold.id },
    );
    await store.clearSession(ctx.phone);
    await sendText(
      ctx.phone,
      MSG.paymentLink({ bookingCode: hold.bookingCode, start, fee: data.amount_inr!, url: link.shortUrl }),
    );
  } catch (error) {
    // Put the card back so the patient can tap Confirm & Pay again.
    await store.saveSession(ctx.phone, "REVIEW_BOOKING", data).catch(() => undefined);
    throw error;
  }
}

async function slotGone(ctx: Context, data: TempData, dateKey: string): Promise<void> {
  await sendText(ctx.phone, MSG.slotTaken);
  await showTimes(ctx, data, "BOOK", dateKey);
}
