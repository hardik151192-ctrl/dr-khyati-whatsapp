import "server-only";
import { BUTTONS } from "../botMenus";
import { sendButtons, sendText } from "../whatsapp";
import { MSG } from "./messages";
import { showDates } from "./picker";
import * as store from "./store";
import type { Context, Step, TempData } from "./types";

/**
 * BTN_BOOK, business rule 6. A case under a year old means a follow-up
 * (Path A); none, or an expired one, means a new case with full intake (Path B).
 * active_case() marks an expired case EXPIRED on the way.
 */
export async function startBooking(ctx: Context): Promise<void> {
  const caseId = await store.getActiveCaseId(ctx.patient.id);
  if (caseId) {
    const data: TempData = { visit_type: "FOLLOW_UP", case_id: caseId };
    await store.saveSession(ctx.phone, "CONFIRM_FOLLOWUP", data);
    await promptFor(ctx, "CONFIRM_FOLLOWUP", data);
    return;
  }
  const data: TempData = { visit_type: "NEW_CASE", case_id: null };
  await store.saveSession(ctx.phone, "ASK_NAME", data);
  await sendText(ctx.phone, MSG.newCaseIntro(ctx.settings.new_case_fee_inr));
  await promptFor(ctx, "ASK_NAME", data);
}

/** Sends the question for an intake step (also used to ask again after a bad answer). */
export async function promptFor(ctx: Context, step: Step, data: TempData): Promise<void> {
  switch (step) {
    case "CONFIRM_FOLLOWUP":
      await sendButtons(
        ctx.phone,
        MSG.followUpOffer(ctx.patient.full_name ?? "there", ctx.settings.followup_fee_inr),
        [BUTTONS.confirmFollowUp, BUTTONS.notNow],
      );
      return;
    case "ASK_NAME":
      await sendText(ctx.phone, MSG.askName);
      return;
    case "ASK_AGE":
      await sendText(ctx.phone, MSG.askAge);
      return;
    case "ASK_GENDER":
      await sendButtons(ctx.phone, MSG.askGender, [BUTTONS.male, BUTTONS.female]);
      return;
    case "ASK_SYMPTOMS":
      await sendText(ctx.phone, data.visit_type === "FOLLOW_UP" ? MSG.askSymptomsFollowUp : MSG.askSymptomsNew);
      return;
    case "ASK_REPORT":
      await sendButtons(ctx.phone, MSG.askReport, [BUTTONS.skipReport]);
      return;
    default:
      await sendText(ctx.phone, MSG.continueAbove);
  }
}

async function advance(ctx: Context, step: Step, data: TempData): Promise<void> {
  await store.saveSession(ctx.phone, step, data);
  await promptFor(ctx, step, data);
}

// --- Answer checks (exported for tests) -------------------------------------

/** Letters (any script), spaces, dots, apostrophes and hyphens; 2 to 60 characters. */
export function parseName(text: string): string | null {
  const name = text.replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 60 && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name) ? name : null;
}

export function parseAge(text: string): number | null {
  const match = /^(\d{1,3})(\s*(years?|yrs?|y))?$/i.exec(text.trim());
  const age = match ? Number(match[1]) : NaN;
  return Number.isInteger(age) && age >= 1 && age <= 120 ? age : null;
}

export function parseGender(replyId: string | null, text: string): "M" | "F" | null {
  if (replyId === BUTTONS.male.id) return "M";
  if (replyId === BUTTONS.female.id) return "F";
  const t = text.trim().toLowerCase();
  if (t === "m" || t === "male") return "M";
  if (t === "f" || t === "female") return "F";
  return null;
}

const MAX_SYMPTOMS = 1000;

// --- Steps ------------------------------------------------------------------

/** Handles an answer to the current intake step. */
export async function handleIntake(ctx: Context): Promise<void> {
  const session = ctx.session!;
  const data = { ...session.data };
  const text = ctx.msg.text?.trim() ?? "";
  const replyId = ctx.msg.replyId;

  switch (session.step) {
    case "CONFIRM_FOLLOWUP":
      if (replyId === BUTTONS.confirmFollowUp.id) return advance(ctx, "ASK_SYMPTOMS", data);
      return promptFor(ctx, "CONFIRM_FOLLOWUP", data);

    case "ASK_NAME": {
      const name = replyId ? null : parseName(text);
      if (!name) {
        await sendText(ctx.phone, MSG.badName);
        return;
      }
      return advance(ctx, "ASK_AGE", { ...data, full_name: name });
    }

    case "ASK_AGE": {
      const age = replyId ? null : parseAge(text);
      if (age === null) {
        await sendText(ctx.phone, MSG.badAge);
        return;
      }
      return advance(ctx, "ASK_GENDER", { ...data, age });
    }

    case "ASK_GENDER": {
      const gender = parseGender(replyId, text);
      if (!gender) {
        await sendText(ctx.phone, MSG.badGender);
        return promptFor(ctx, "ASK_GENDER", data);
      }
      return advance(ctx, "ASK_SYMPTOMS", { ...data, gender });
    }

    case "ASK_SYMPTOMS": {
      if (replyId || text.length < 3) {
        await sendText(ctx.phone, MSG.badSymptoms);
        return;
      }
      return advance(ctx, "ASK_REPORT", { ...data, symptoms: text.slice(0, MAX_SYMPTOMS) });
    }

    case "ASK_REPORT": {
      if (ctx.msg.hasMedia) {
        // Business rule 3: never download the file; just note that one was sent.
        const next = { ...data, has_report: true };
        await sendText(ctx.phone, MSG.reportReceived);
        await store.logEvent("REPORT_RECEIVED", { during: "intake" }, { patientId: ctx.patient.id });
        return showDates(ctx, next, "BOOK");
      }
      if (replyId === BUTTONS.skipReport.id || /^(skip|no|none|no report)$/i.test(text)) {
        return showDates(ctx, { ...data, has_report: data.has_report ?? false }, "BOOK");
      }
      return promptFor(ctx, "ASK_REPORT", data);
    }
  }
}

/** A report sent at some other step is noted; the patient carries on where they were. */
export async function reportDuringSession(ctx: Context): Promise<void> {
  const session = ctx.session!;
  if (session.data.appointment_id) {
    await store.markReport(session.data.appointment_id);
  } else {
    await store.saveSession(ctx.phone, session.step, { ...session.data, has_report: true });
  }
  await store.logEvent(
    "REPORT_RECEIVED",
    { during: session.step },
    { patientId: ctx.patient.id, entityId: session.data.appointment_id },
  );
  await sendText(ctx.phone, MSG.reportReceived);
  if (session.step.startsWith("ASK_") || session.step === "CONFIRM_FOLLOWUP") {
    await promptFor(ctx, session.step, session.data);
  } else {
    await sendText(ctx.phone, MSG.continueAbove);
  }
}

/**
 * BTN_EDIT_DETAILS: back to the first question (name for a new case, symptoms
 * for a follow-up). Answers so far stay in the session; a report already sent
 * stays noted. The chosen slot is dropped and picked again.
 */
export async function editDetails(ctx: Context): Promise<void> {
  const data = { ...ctx.session!.data };
  delete data.slot_start;
  delete data.slot_end;
  delete data.amount_inr;
  delete data.date_key;
  await advance(ctx, data.visit_type === "FOLLOW_UP" ? "ASK_SYMPTOMS" : "ASK_NAME", data);
}
