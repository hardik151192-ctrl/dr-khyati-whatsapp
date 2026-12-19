import "server-only";
import { BUTTONS, WELCOME_MENU } from "../botMenus";
import { sendButtons, sendText } from "../whatsapp";
import { MSG } from "./messages";
import * as store from "./store";
import type { Context } from "./types";

/** Business rule 5: clears any half-finished chat and shows the 3-button menu. */
export async function sendWelcome(ctx: Context): Promise<void> {
  await store.clearSession(ctx.phone);
  await sendButtons(ctx.phone, MSG.welcome, WELCOME_MENU);
}

/** BTN_VIEW: the next confirmed appointment, with a quick Reschedule button. */
export async function viewAppointment(ctx: Context): Promise<void> {
  const appt = await store.getCurrentAppointment(ctx.patient.id, ctx.now);
  if (!appt) {
    await sendButtons(ctx.phone, MSG.noUpcoming, [BUTTONS.book]);
    return;
  }
  const card = MSG.appointmentCard({
    bookingCode: appt.booking_code,
    caseNumber: appt.case_number,
    start: new Date(appt.slot_start),
    visitType: appt.visit_type,
    rescheduleCount: appt.reschedule_count,
  });
  await sendButtons(ctx.phone, card, [BUTTONS.reschedule]);
}

/**
 * BTN_NOT_NOW: ends the chat and marks the lead DROPPED_OFF for the nudges.
 * A patient who already has an upcoming appointment keeps their status: they
 * declined an extra booking, they did not drop off.
 */
export async function notNow(ctx: Context): Promise<void> {
  await store.clearSession(ctx.phone);
  const upcoming = await store.getCurrentAppointment(ctx.patient.id, ctx.now);
  if (!upcoming) {
    await store.updatePatient(ctx.patient.id, { lead_status: "DROPPED_OFF" });
    await store.logEvent("LEAD_DROPPED_OFF", { step: ctx.session?.step ?? null }, { patientId: ctx.patient.id });
  }
  await sendText(ctx.phone, MSG.notNow);
}

/** Business rule 3, outside a booking chat: note the report on the next appointment. */
export async function reportWithoutSession(ctx: Context): Promise<void> {
  const appt = await store.getCurrentAppointment(ctx.patient.id, ctx.now);
  if (!appt) {
    await sendText(ctx.phone, MSG.reportReceived);
    await sendButtons(ctx.phone, MSG.welcome, WELCOME_MENU);
    return;
  }
  await store.markReport(appt.id);
  await store.logEvent(
    "REPORT_RECEIVED",
    { booking_code: appt.booking_code },
    { patientId: ctx.patient.id, entityId: appt.id },
  );
  await sendText(ctx.phone, MSG.reportOnAppointment(appt.booking_code));
}
