import type { BotSettings, VisitType } from "../database.types";
import { formatDateIST, formatTimeIST } from "../time";

/** All patient-facing wording lives here so it can be reviewed in one place. */

export const contactOf = (settings: BotSettings) => settings.clinic_contact_number?.trim() || "the clinic";

export const visitLabel = (type: VisitType) => (type === "NEW_CASE" ? "New Case" : "Follow-Up");
export const genderLabel = (gender: "M" | "F" | null | undefined) =>
  gender === "M" ? "Male" : gender === "F" ? "Female" : "-";
/** "Mon, 21 Dec, 10:30 AM IST" */
export const slotLabel = (start: Date) => `${formatDateIST(start)}, ${formatTimeIST(start)} IST`;

export const MSG = {
  paused: (settings: BotSettings) =>
    `Dr. Khyati Patel's online booking is temporarily paused. Please contact ${contactOf(settings)}.`,

  welcome:
    "Namaste! 🙏 Welcome to Dr. Khyati Patel's online clinic.\n\n" +
    "Consultations happen on a *WhatsApp Video Call* from Dr. Khyati. How can we help you today?",

  optedOut:
    "You won't get any more messages from our booking assistant. " +
    "If you have a paid appointment, you will still get its confirmation and a reminder before the call.\n\n" +
    "Reply *START* any time to use the booking assistant again.",
  optedIn: "Welcome back! The booking assistant is on again.",
  error: "Sorry, something went wrong on our side. Please try again in a minute, or send *Hi* to start over.",

  unsupported: "Sorry, I can only read typed messages, button taps, and photo or PDF reports.",

  // --- View / Not now ---
  noUpcoming: "You have no upcoming appointments. Would you like to book one?",
  appointmentCard: (a: {
    bookingCode: string;
    caseNumber: string | null;
    start: Date;
    visitType: VisitType;
    rescheduleCount: number;
  }) =>
    "*Your upcoming appointment*\n\n" +
    `Booking ID: *${a.bookingCode}*\n` +
    `Case ID: ${a.caseNumber ?? "-"}\n` +
    `Date & Time: *${slotLabel(a.start)}*\n` +
    `Visit Type: ${visitLabel(a.visitType)}\n` +
    `Reschedules used: ${a.rescheduleCount}/2\n\n` +
    "Dr. Khyati will call you on WhatsApp Video at this time.",
  notNow: "No problem! Whenever you're ready, just send *Hi* and we'll help you book. Take care. 🙏",

  // --- Intake ---
  followUpOffer: (name: string, fee: number) =>
    `Welcome back, ${name}! Would you like to book a Follow-Up WhatsApp Video Consultation ` +
    `with Dr. Khyati Patel (Fee: ₹${fee})?`,
  newCaseIntro: (fee: number) =>
    `Let's book a *New Case* WhatsApp Video Consultation with Dr. Khyati Patel (Fee: ₹${fee}).\n\n` +
    "First, a few details about the patient.",
  askName: "Please type the patient's *full name*.",
  badName: "Please type a valid full name (letters only, 2 to 60 characters).",
  askAge: "Please type the patient's *age* in years (for example: 34).",
  badAge: "Please type the age as a number between 1 and 120.",
  askGender: "Please select the patient's *gender*.",
  badGender: "Please tap *Male* or *Female*.",
  askSymptomsNew: "Please describe the *main symptoms or health concern*, and how long it has been going on.",
  askSymptomsFollowUp: "Please share an *update on your symptoms* since your last consultation.",
  badSymptoms: "Please describe the symptoms in a few words (at least 3 characters).",
  askReport:
    "If you have a medical report, send it now as a *photo or PDF*. " +
    "Dr. Khyati will see it here in WhatsApp.\n\nNo report? Tap *Skip Report*.",
  reportReceived: "Report received!",
  reportOnAppointment: (bookingCode: string) =>
    `Report received! Dr. Khyati will see it before your consultation (${bookingCode}).`,
  continueAbove: "Please continue with the options above.",

  // --- Picker ---
  pickDate: "Please choose a *date* for your WhatsApp Video Consultation. All times are in IST.",
  pickDateReschedule: (current: Date, used: number) =>
    `Your current slot: *${slotLabel(current)}* (reschedules used: ${used}/2).\n\n` +
    "Please choose a *new date*. All times are in IST.",
  noMoreDates: "There are no more open dates in the next 60 days. Here are the earliest ones again.",
  noDates: (settings: BotSettings) =>
    `Sorry, there are no open slots in the next 60 days. Please contact ${contactOf(settings)}.`,
  pickTime: (dateLabel: string) => `Please choose a *time* on ${dateLabel}. All times are in IST.`,
  dateFull: "Sorry, there are no open times left on that date. Please choose another date.",
  slotTaken: "Sorry, that time was just taken. Please choose another time.",
  chooseFromList: "Please choose an option from the list.",

  // --- Review & pay ---
  review: (r: {
    name: string;
    age: number | null | undefined;
    gender: "M" | "F" | null | undefined;
    visitType: VisitType;
    start: Date;
    hasReport: boolean;
    fee: number;
  }) =>
    "*Please review your booking*\n\n" +
    `Name: ${r.name}\n` +
    `Age: ${r.age ?? "-"}\n` +
    `Gender: ${genderLabel(r.gender)}\n` +
    `Visit Type: ${visitLabel(r.visitType)}\n` +
    `Date & Time: *${slotLabel(r.start)}*\n` +
    `Report Attached: ${r.hasReport ? "Yes" : "No"}\n` +
    `Fee: *₹${r.fee}*\n\n` +
    "Tap *Confirm & Pay* to hold this slot, or *Edit Details* to change anything.",
  paymentLinkFailed: "Sorry, we could not create your payment link just now. Please tap *Confirm & Pay* again.",
  paymentLink: (p: { bookingCode: string; start: Date; fee: number; url: string }) =>
    `Booking ID: *${p.bookingCode}*\n\n` +
    `Your slot *${slotLabel(p.start)}* is held for *15 minutes*.\n\n` +
    `Pay *₹${p.fee}* here to confirm it:\n${p.url}\n\n` +
    "If payment is not completed within 15 minutes, the slot is released. " +
    "Bookings can be rescheduled (up to 2 times) but are not cancellable or refundable.",
  processing: "Please wait a moment, we're working on your request…",

  // --- Reschedule ---
  pickPaidSlot: (bookingCode: string) =>
    `Your payment for *${bookingCode}* is received. Please choose a *date* for your consultation. ` +
    "All times are in IST. This does not count as a reschedule.",
  noUpcomingToReschedule: "You have no upcoming appointment to reschedule. Would you like to book one?",
  rescheduleBlocked: (settings: BotSettings) =>
    "You have reached the maximum of 2 reschedules (or your slot is less than 2 hours away). " +
    "As per clinic policy, no refund is applicable. " +
    `Please contact the clinic directly at ${contactOf(settings)}.`,
  rescheduleFailed: (settings: BotSettings) =>
    `Sorry, this appointment cannot be rescheduled here. Please contact ${contactOf(settings)}.`,
  rescheduled: (bookingCode: string, start: Date, used: number) =>
    `Your appointment *${bookingCode}* is rescheduled to *${slotLabel(start)}*.\n` +
    `Reschedules used: ${used}/2. Dr. Khyati will call you on WhatsApp Video at this time.`,
};
