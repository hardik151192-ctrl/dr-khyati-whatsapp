import "server-only";
import { BUTTONS } from "../botMenus";
import { moveEvent, type Interval } from "../googleCalendar";
import { finishConfirmedBooking } from "../jobs/payment";
import { sendButtons, sendTemplate, sendText } from "../whatsapp";
import { MSG, slotLabel } from "./messages";
import { showDates, showTimes } from "./picker";
import * as store from "./store";
import { TEMPLATE_LANGUAGE, TEMPLATES } from "../templates";
import type { Context, TempData } from "./types";

const MAX_RESCHEDULES = 2;
const MIN_NOTICE_MS = 2 * 60 * 60_000;

/** BTN_RESCHEDULE or "reschedule", business rule 10. */
export async function startReschedule(ctx: Context): Promise<void> {
  await store.clearSession(ctx.phone);
  const appt = await store.getCurrentAppointment(ctx.patient.id, ctx.now);
  if (!appt) {
    // Paid after the slot was lost: choosing a first slot is not a reschedule.
    const unslotted = await store.getUnslottedPaidAppointment(ctx.patient.id);
    if (unslotted) {
      await showDates(ctx, { appointment_id: unslotted.id, first_slot: true, date_offset: 0 }, "RESCHEDULE", {
        intro: MSG.pickPaidSlot(unslotted.booking_code),
      });
      return;
    }
    await sendButtons(ctx.phone, MSG.noUpcomingToReschedule, [BUTTONS.book]);
    return;
  }

  const start = new Date(appt.slot_start);
  const tooLate = start.getTime() < ctx.now.getTime() + MIN_NOTICE_MS;
  if (appt.reschedule_count >= MAX_RESCHEDULES || tooLate) {
    await blocked(ctx, appt.id, {
      booking_code: appt.booking_code,
      reschedule_count: appt.reschedule_count,
      reason: tooLate ? "TOO_LATE" : "LIMIT_REACHED",
    });
    return;
  }

  await showDates(ctx, { appointment_id: appt.id, date_offset: 0 }, "RESCHEDULE", {
    intro: MSG.pickDateReschedule(start, appt.reschedule_count),
  });
}

async function blocked(ctx: Context, appointmentId: string, payload: Record<string, string | number>) {
  await store.logEvent("RESCHEDULE_BLOCKED", payload, { patientId: ctx.patient.id, entityId: appointmentId });
  await store.clearSession(ctx.phone);
  await sendText(ctx.phone, MSG.rescheduleBlocked(ctx.settings));
}

/**
 * RESCHEDULE_PICK_TIME: move the appointment. reschedule_appointment() checks
 * the policy again inside one transaction, increments reschedule_count, resets
 * both reminders and logs APPOINTMENT_RESCHEDULED.
 */
export async function completeReschedule(ctx: Context, data: TempData, slot: Interval): Promise<void> {
  const appointmentId = data.appointment_id!;
  if (!(await store.claimStep(ctx.phone, "RESCHEDULE_PICK_TIME"))) return;

  let result;
  try {
    result = await store.rescheduleAppointment(appointmentId, slot.start.toISOString(), slot.end.toISOString());
  } catch (error) {
    await store.saveSession(ctx.phone, "RESCHEDULE_PICK_TIME", data).catch(() => undefined);
    throw error;
  }

  switch (result) {
    case "OK":
      break;
    case "SLOT_TAKEN":
      await store.saveSession(ctx.phone, "RESCHEDULE_PICK_TIME", data);
      await sendText(ctx.phone, MSG.slotTaken);
      return showTimes(ctx, data, "RESCHEDULE", data.date_key!);
    case "LIMIT_REACHED":
    case "TOO_LATE":
      return blocked(ctx, appointmentId, { reason: result });
    default:
      await store.logEvent("RESCHEDULE_FAILED", { reason: result }, { patientId: ctx.patient.id, entityId: appointmentId });
      await store.clearSession(ctx.phone);
      await sendText(ctx.phone, MSG.rescheduleFailed(ctx.settings));
      return;
  }

  await store.clearSession(ctx.phone);
  if (data.first_slot) {
    // Same as a fresh payment: calendar event plus booking_confirmed_dr_khyati.
    return finishConfirmedBooking(appointmentId);
  }
  const appt = await store.getAppointment(appointmentId);
  if (!appt) return;

  // The booking has moved; a calendar problem is logged for the doctor, not shown to the patient.
  if (appt.calendar_event_id) {
    await moveEvent(appt.calendar_event_id, slot.start, slot.end).catch((error) =>
      store.logEvent(
        "CALENDAR_UPDATE_FAILED",
        { booking_code: appt.booking_code, error: String(error) },
        { patientId: ctx.patient.id, entityId: appointmentId },
      ),
    );
  } else {
    await store.logEvent(
      "CALENDAR_UPDATE_SKIPPED",
      { booking_code: appt.booking_code, reason: "no calendar_event_id" },
      { patientId: ctx.patient.id, entityId: appointmentId },
    );
  }

  await sendRescheduled(ctx, appt.booking_code, slot.start, appt.reschedule_count);
}

/** Sends the approved template; falls back to plain text if Meta rejects it (e.g. not approved yet). */
async function sendRescheduled(ctx: Context, bookingCode: string, start: Date, used: number): Promise<void> {
  try {
    await sendTemplate(ctx.phone, TEMPLATES.rescheduled, TEMPLATE_LANGUAGE, [
      ctx.patient.full_name ?? "Patient",
      bookingCode,
      slotLabel(start),
    ]);
  } catch (error) {
    await store.logEvent(
      "TEMPLATE_SEND_FAILED",
      { template: TEMPLATES.rescheduled, error: String(error) },
      { patientId: ctx.patient.id },
    );
    await sendText(ctx.phone, MSG.rescheduled(bookingCode, start, used));
  }
}
