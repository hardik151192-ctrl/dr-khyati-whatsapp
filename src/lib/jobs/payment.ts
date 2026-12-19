import "server-only";
import type { ConfirmPaymentResult } from "../database.types";
import { createEvent } from "../googleCalendar";
import type { PaidLink } from "../razorpay";
import * as notify from "./notify";
import * as store from "./store";

/**
 * Step 1 of a payment, run before the webhook answers: record it in the
 * database. Throws only on a database error, so Razorpay retries.
 */
export async function recordPayment(paid: PaidLink): Promise<ConfirmPaymentResult> {
  const result = await store.confirmPayment(paid.appointmentId, paid.paymentId);
  if (result === "NOT_FOUND") {
    await store.logEvent("PAYMENT_UNKNOWN_APPOINTMENT", { ...paid });
  }
  return result;
}

/**
 * Step 2, run after the webhook has answered: calendar event and WhatsApp
 * confirmation (CONFIRMED), or a request to pick a new slot (NEEDS_NEW_SLOT).
 * Never throws: the booking is already confirmed in the database, so any
 * failure here is logged as POST_PAYMENT_ERROR for the doctor to follow up.
 */
export async function afterPayment(result: ConfirmPaymentResult, paid: PaidLink): Promise<void> {
  if (result === "CONFIRMED") return finishConfirmedBooking(paid.appointmentId, paid);
  if (result !== "NEEDS_NEW_SLOT") return;

  const details = await store.getBookingDetails(paid.appointmentId).catch(() => null);
  if (!details) return;
  try {
    await notify.needsNewSlot({
      phone: details.patient.phone,
      bookingCode: details.appointment.booking_code,
      amountInr: details.appointment.amount_inr,
    });
  } catch (error) {
    await postPaymentError(details.patient.id, paid.appointmentId, "whatsapp", error);
  }
}

/**
 * Creates the Google Calendar event (once) and sends booking_confirmed_dr_khyati.
 * Also used when a patient who paid late picks their new slot.
 */
export async function finishConfirmedBooking(appointmentId: string, paid?: PaidLink): Promise<void> {
  let details: store.BookingDetails | null;
  try {
    details = await store.getBookingDetails(appointmentId);
  } catch (error) {
    await postPaymentError(undefined, appointmentId, "load", error);
    return;
  }
  if (!details) return;
  const { appointment: appt, patient, caseNumber } = details;

  if (paid && paid.amountInr !== appt.amount_inr) {
    await store.logEvent(
      "PAYMENT_AMOUNT_MISMATCH",
      { booking_code: appt.booking_code, expected_inr: appt.amount_inr, paid_inr: paid.amountInr },
      { patientId: patient.id, entityId: appt.id },
    );
  }

  if (!appt.calendar_event_id) {
    try {
      const eventId = await createEvent({
        appointmentId: appt.id,
        bookingCode: appt.booking_code,
        caseNumber,
        visitType: appt.visit_type,
        fullName: patient.full_name ?? `+${patient.phone}`,
        age: patient.age,
        gender: patient.gender,
        phone: patient.phone,
        symptoms: appt.symptoms,
        hasReport: appt.has_report,
        start: new Date(appt.slot_start),
        end: new Date(appt.slot_end),
      });
      await store.setCalendarEventId(appt.id, eventId);
    } catch (error) {
      await postPaymentError(patient.id, appt.id, "calendar", error);
    }
  }

  try {
    await notify.bookingConfirmed({
      patientId: patient.id,
      phone: patient.phone,
      fullName: patient.full_name,
      bookingCode: appt.booking_code,
      caseNumber,
      start: new Date(appt.slot_start),
    });
  } catch (error) {
    await postPaymentError(patient.id, appt.id, "whatsapp", error);
  }
}

async function postPaymentError(patientId: string | undefined, appointmentId: string, stage: string, error: unknown) {
  console.error("Post-payment step failed", stage, appointmentId, error);
  await store
    .logEvent("POST_PAYMENT_ERROR", { stage, error: String(error) }, { patientId, entityId: appointmentId })
    .catch(() => undefined);
}
