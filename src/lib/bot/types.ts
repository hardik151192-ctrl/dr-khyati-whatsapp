import type { BotSettings, Patient, VisitType } from "../database.types";
import type { IncomingMessage } from "../whatsapp";

/** Where a patient is in the conversation (bot_sessions.current_step). */
export type Step =
  | "CONFIRM_FOLLOWUP"
  | "ASK_NAME"
  | "ASK_AGE"
  | "ASK_GENDER"
  | "ASK_SYMPTOMS"
  | "ASK_REPORT"
  | "PICK_DATE"
  | "PICK_TIME"
  | "REVIEW_BOOKING"
  | "RESCHEDULE_PICK_DATE"
  | "RESCHEDULE_PICK_TIME"
  /** Set while Confirm & Pay or a reschedule runs, so a double tap cannot run it twice. */
  | "PROCESSING";

/** bot_sessions.temp_data. Every field is optional: it fills in as the chat goes on. */
export type TempData = {
  visit_type?: VisitType;
  case_id?: string | null;
  full_name?: string;
  age?: number;
  gender?: "M" | "F";
  symptoms?: string;
  has_report?: boolean;
  /** Date picker paging: how many dates were skipped, and the last date key shown. */
  date_offset?: number;
  date_cursor?: string;
  date_key?: string; // "2026-12-21", the date picked in step 1
  slot_start?: string; // ISO
  slot_end?: string;
  amount_inr?: number; // the fee shown on the review card
  appointment_id?: string; // reschedule: the appointment being moved
  first_slot?: boolean; // paid after the hold lapsed: choosing a slot, not a reschedule
};

export type Session = { step: Step; data: TempData; updatedAt: string };

/** Everything a handler needs about the message being answered. */
export type Context = {
  msg: IncomingMessage;
  phone: string;
  patient: Patient;
  settings: BotSettings;
  session: Session | null;
  now: Date;
};
