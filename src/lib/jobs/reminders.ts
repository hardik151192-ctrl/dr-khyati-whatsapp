import "server-only";
import * as notify from "./notify";
import * as store from "./store";

export type CronSummary = {
  expired_holds: number;
  reminders_sent: number;
  reminders_failed: number;
  nudge_1_sent: number;
  nudge_2_sent: number;
  nudges_failed: number;
  nudges_skipped: boolean; // bot paused
  errors: string[];
};

/**
 * The 2-minute cron. Three independent tasks: a failure in one is logged as
 * CRON_ERROR and the others still run.
 */
export async function runReminderJobs(): Promise<CronSummary> {
  const summary: CronSummary = {
    expired_holds: 0,
    reminders_sent: 0,
    reminders_failed: 0,
    nudge_1_sent: 0,
    nudge_2_sent: 0,
    nudges_failed: 0,
    nudges_skipped: false,
    errors: [],
  };

  const tasks: [string, () => Promise<void>][] = [
    ["expire_holds", () => expireHolds(summary)],
    ["pre_call_reminders", () => sendPreCallReminders(summary)],
    ["health_nudges", () => sendHealthNudges(summary)],
  ];
  for (const [name, task] of tasks) {
    try {
      await task();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      summary.errors.push(`${name}: ${message}`);
      console.error("Cron task failed", name, error);
      await store.logEvent("CRON_ERROR", { task: name, error: message }).catch(() => undefined);
    }
  }
  return summary;
}

/** Task 1: release unpaid holds older than 15 minutes (the SQL logs and marks DROPPED_OFF). */
async function expireHolds(summary: CronSummary): Promise<void> {
  summary.expired_holds = await store.expireStaleHolds();
}

/** Task 2: appointment_ready_5min, 2 to 5 minutes before the call. Sent even while the bot is paused: the patient has paid. */
async function sendPreCallReminders(summary: CronSummary): Promise<void> {
  for (const r of await store.claimDueReminders()) {
    const ids = { patientId: r.patient_id, entityId: r.appointment_id };
    try {
      await notify.preCallReminder({
        patientId: r.patient_id,
        phone: r.phone,
        fullName: r.full_name,
        start: new Date(r.slot_start),
      });
      summary.reminders_sent++;
      await store.logEvent("REMINDER_5M_SENT", { booking_code: r.booking_code, slot_start: r.slot_start }, ids);
    } catch (error) {
      summary.reminders_failed++;
      await store.releaseReminder(r.appointment_id);
      await store.logEvent("REMINDER_5M_FAILED", { booking_code: r.booking_code, error: String(error) }, ids);
    }
  }
}

/** Task 3: up to 2 nudges per unbooked lead; none while the bot is paused. */
async function sendHealthNudges(summary: CronSummary): Promise<void> {
  const settings = await store.getBotSettings();
  if (!settings.bot_active) {
    summary.nudges_skipped = true;
    return;
  }
  for (const n of await store.claimDueNudges()) {
    const event = `HEALTH_NUDGE_${n.nudge_number}`;
    try {
      const target = { phone: n.phone, fullName: n.full_name };
      await (n.nudge_number === 1 ? notify.healthNudge1(target) : notify.healthNudge2(target));
      if (n.nudge_number === 1) summary.nudge_1_sent++;
      else summary.nudge_2_sent++;
      await store.logEvent(`${event}_SENT`, { nudge_count: n.nudge_number }, { patientId: n.patient_id });
    } catch (error) {
      // The nudge stays counted: retrying every 2 minutes would spam a number
      // that cannot receive it (blocked, not on WhatsApp ...).
      summary.nudges_failed++;
      await store.logEvent(`${event}_FAILED`, { error: String(error) }, { patientId: n.patient_id });
    }
  }
}
