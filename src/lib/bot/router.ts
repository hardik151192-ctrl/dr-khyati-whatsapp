import "server-only";
import { BUTTONS } from "../botMenus";
import { sendText, type IncomingMessage } from "../whatsapp";
import { editDetails, handleIntake, reportDuringSession, startBooking } from "./intake";
import { notNow, reportWithoutSession, sendWelcome, viewAppointment } from "./menu";
import { MSG } from "./messages";
import { handlePicker, isPickerReply } from "./picker";
import { startReschedule } from "./reschedule";
import { confirmAndPay, showReview } from "./review";
import * as store from "./store";
import type { Context } from "./types";

const GREETING = /^(hi+|hello+|hey|menu|start|namaste|book appointment)[\s!.🙏]*$/iu;
const RESCHEDULE = /^reschedule[\s!.]*$/i;
/** Opt-out and opt-in words. They work even while the bot is paused. */
const STOP = /^(stop|unsubscribe|stop all)[\s!.]*$/i;
const START = /^(start|unstop|subscribe)[\s!.]*$/i;
/**
 * Taps on template quick-reply buttons arrive with the payload set when the
 * template was sent, or the button's own text if none was. Map the text too.
 */
const TEMPLATE_BUTTON_TEXT: Record<string, string> = {
  reschedule: BUTTONS.reschedule.id,
  "pick new slot": BUTTONS.reschedule.id,
  "book now": BUTTONS.book.id,
  "book appointment": BUTTONS.book.id,
  "maybe later": BUTTONS.notNow.id,
  "not now": BUTTONS.notNow.id,
};

function normalize(msg: IncomingMessage): IncomingMessage {
  if (msg.type !== "button" || msg.replyId?.startsWith("BTN_")) return msg;
  return { ...msg, replyId: TEMPLATE_BUTTON_TEXT[msg.text?.trim().toLowerCase() ?? ""] ?? null };
}

const INTAKE_STEPS = new Set(["CONFIRM_FOLLOWUP", "ASK_NAME", "ASK_AGE", "ASK_GENDER", "ASK_SYMPTOMS", "ASK_REPORT"]);

/**
 * Entry point for one incoming WhatsApp message. Never throws: a failure is
 * written to audit_logs as BOT_ERROR and the patient gets a short apology.
 */
export async function handleMessage(msg: IncomingMessage, now = new Date()): Promise<void> {
  let patientId: string | undefined;
  let step: string | null = null;
  try {
    // Business rule 4: every number becomes a lead, even while the bot is paused.
    ({ patientId } = await store.captureLead(msg.from, msg.profileName));

    let patient = await store.getPatient(patientId);
    const typed = msg.type === "text" ? (msg.text?.trim() ?? "") : "";

    // Reply STOP: no more bot messages or nudges (bot_muted). Only the
    // confirmation and pre-call reminder of a paid appointment still go out.
    if (STOP.test(typed)) {
      if (!patient.bot_muted) {
        await store.updatePatient(patientId, { bot_muted: true });
        await store.clearSession(msg.from);
        await store.logEvent("PATIENT_OPTED_OUT", {}, { patientId });
        await sendText(msg.from, MSG.optedOut);
      }
      return;
    }
    if (patient.bot_muted) {
      if (!START.test(typed)) return;
      await store.updatePatient(patientId, { bot_muted: false });
      await store.logEvent("PATIENT_OPTED_IN", {}, { patientId });
      patient = { ...patient, bot_muted: false };
      await sendText(msg.from, MSG.optedIn);
    }

    const settings = await store.getBotSettings();
    if (!settings.bot_active) {
      await sendText(msg.from, MSG.paused(settings));
      return;
    }

    const session = await store.getSession(msg.from, now);
    step = session?.step ?? null;
    await route({ msg: normalize(msg), phone: msg.from, patient, settings, session, now });
  } catch (error) {
    console.error("WhatsApp bot error", error);
    await store
      .logEvent(
        "BOT_ERROR",
        { message_id: msg.id, step, error: error instanceof Error ? error.message : String(error) },
        { patientId },
      )
      .catch(() => undefined);
    await sendText(msg.from, MSG.error).catch(() => undefined);
  }
}

async function route(ctx: Context): Promise<void> {
  const { msg, session } = ctx;
  const id = msg.replyId;
  const text = msg.text?.trim() ?? "";

  // Menu buttons work from anywhere, including old messages further up the chat.
  switch (id) {
    case BUTTONS.book.id:
      return startBooking(ctx);
    case BUTTONS.view.id:
      return viewAppointment(ctx);
    case BUTTONS.reschedule.id:
      return startReschedule(ctx);
    case BUTTONS.notNow.id:
      return notNow(ctx);
  }
  if (!id && GREETING.test(text)) return sendWelcome(ctx);
  if (!id && RESCHEDULE.test(text)) return startReschedule(ctx);

  if (!session) {
    if (msg.hasMedia) return reportWithoutSession(ctx);
    return sendWelcome(ctx);
  }

  if (msg.hasMedia && session.step !== "ASK_REPORT") return reportDuringSession(ctx);
  if (!id && !text && !msg.hasMedia) {
    await sendText(ctx.phone, MSG.unsupported);
    return;
  }

  switch (session.step) {
    case "PICK_DATE":
    case "PICK_TIME":
      return handlePicker(ctx, "BOOK");
    case "RESCHEDULE_PICK_DATE":
    case "RESCHEDULE_PICK_TIME":
      return handlePicker(ctx, "RESCHEDULE");
    case "REVIEW_BOOKING":
      if (id === BUTTONS.confirmPay.id) return confirmAndPay(ctx);
      if (id === BUTTONS.editDetails.id) return editDetails(ctx);
      if (isPickerReply(id)) return handlePicker(ctx, "BOOK"); // a tap on an earlier date/time list
      return showReview(ctx, session.data);
    case "PROCESSING":
      await sendText(ctx.phone, MSG.processing);
      return;
    default:
      if (INTAKE_STEPS.has(session.step)) return handleIntake(ctx);
      return sendWelcome(ctx);
  }
}
