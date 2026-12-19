@AGENTS.md

# Project Specification: Dr. Khyati Patel — WhatsApp Consultation & CRM Automation (v2)

## 1. Project Overview & Tech Stack
Build a full-stack WhatsApp appointment booking, patient retention, and single-doctor CRM/admin dashboard for **Dr. Khyati Patel**.

- **Framework:** Next.js (App Router, TypeScript, Tailwind CSS)
- **Database & Auth:** Supabase (PostgreSQL + Supabase Auth for single-admin login)
- **Messaging:** Meta WhatsApp Cloud API (Official Graph API; doctor uses WhatsApp Coexistence on her phone to make native WhatsApp Video Calls)
- **Payments:** Razorpay Payment Links API (India / INR only — domestic UPI, cards, netbanking)
- **Calendar:** Google Calendar API (FreeBusy check + Event Create/Update in `Asia/Kolkata` IST)
- **Hosting / Cron:** Vercel (Free tier) + Cron job hitting `/api/cron/reminders` every 2 minutes

---

## 2. Core Business Rules (Strict)
1. **Geography & Currency:** India-only patients. All slots and timestamps are strictly **IST (`Asia/Kolkata`)**. All payments are in **INR (₹)**.
2. **Video Calls:** Consultations happen **only on WhatsApp Video Call** initiated by Dr. Khyati. Do not integrate Zoom or Google Meet.
3. **Medical Reports:** Patients may optionally send an image or PDF report in WhatsApp. **Do NOT download or store the file** in cloud storage. Detect if media was sent, set `has_report = true` on the appointment, and reply *"Report received!"* (Dr. Khyati views reports directly in WhatsApp).
4. **Automatic Lead Capture:** The moment ANY phone number sends a message, immediately upsert them into `patients` as a lead (`lead_status = 'NEW_LEAD'`), regardless of whether they complete intake or book.
5. **Welcome Menu (3 Options):** When a patient starts a chat (e.g., `"Hi"` / `"Book Appointment"`), show 3 interactive buttons:
   - **`Book Appointment`**
   - **`View My Appointment`** *(Shows their latest confirmed Booking ID, Case ID, Date & Time in IST, and a quick `Reschedule` button)*
   - **`Reschedule`**
6. **1-Year Case Rule (New Case vs. Follow-Up):**
   - **New Patient OR Existing Patient with expired case (>365 days since `opened_at`):** Generate a new `case_number` (e.g., `DKP-2026-0001`), run full intake (Name, Age, Gender, Symptoms, Optional Report), and charge `new_case_fee_inr`.
   - **Returning Patient within 1 Year (Active Case):** Greet by name, skip Age/Gender, ask only for updated symptoms + optional new report, link to existing `case_id`, and charge `followup_fee_inr`.
7. **Two-Step IST Date → Time Picker:**
   - **Step 1 (Pick Date):** Show the next 3 available working dates + a **`View More Dates`** option (loads the next 3 dates).
   - **Step 2 (Pick Time):** Once a date is chosen, show only the open IST time slots for that specific date (excluding booked slots and active 15-min payment holds).
8. **Pre-Payment Review Card (`Confirm & Pay` / `Edit Details`):**
   - Before generating the Razorpay payment link, display a clean summary card: **Name, Age, Gender, Visit Type, Selected Date & Time (IST), and Fee (₹)** with two interactive buttons: **`Confirm & Pay`** and **`Edit Details`**.
   - Tapping **`Edit Details`** lets the patient restart intake or pick a different slot without losing their session.
9. **15-Minute Slot Lock & Unique Booking ID:**
   - On **`Confirm & Pay`**, generate a short unique `booking_code` (e.g., `DKP-1001`), lock the slot as `PENDING_PAYMENT` for 15 minutes, and send the Razorpay INR Payment Link.
   - If unpaid after 15 minutes, mark `EXPIRED` and release the slot.
10. **Reschedule-Only Policy (No Cancel / No Refund):**
    - Patients can reschedule up to **2 times** per paid booking, provided the appointment is **more than 2 hours away**.
    - On attempt #3 (or within 2 hours of the slot), block rescheduling and reply:
      *"You have reached the maximum of 2 reschedules. As per clinic policy, no refund is applicable. Please contact the clinic directly at {clinic_contact_number}."*
11. **Automated Health Nudges (Drop-Off Recovery):**
    - If a lead/patient drops off without booking, send up to **2 automated nudges** (Nudge 1 after 2 hours; Nudge 2 after 24 hours via approved template). Stop after 2 nudges.
12. **2–5 Minute Pre-Call Reminder:** Send an automated WhatsApp template 2 to 5 minutes before the scheduled slot telling the patient to be ready for Dr. Khyati's WhatsApp video call.

---

## 3. Database Schema (`supabase/schema.sql`)
Create the following PostgreSQL tables in Supabase:

1. **`patients`**
   - `id` (UUID PK), `phone` (TEXT UNIQUE, E.164 e.g. `919876543210`), `full_name` (TEXT), `age` (INT), `gender` (TEXT: `'M' | 'F'`), `lead_status` (TEXT: `'NEW_LEAD' | 'DROPPED_OFF' | 'BOOKED' | 'RETURNING'`), `nudge_count` (INT DEFAULT 0), `follow_up_date` (DATE), `doctor_notes` (TEXT), `last_message_at` (TIMESTAMPTZ), `last_nudge_at` (TIMESTAMPTZ), `created_at` (TIMESTAMPTZ)
2. **`cases`**
   - `id` (UUID PK), `patient_id` (UUID FK -> patients), `case_number` (TEXT UNIQUE, e.g. `DKP-2026-0001`), `opened_at` (TIMESTAMPTZ DEFAULT now()), `expires_at` (TIMESTAMPTZ DEFAULT now() + INTERVAL '365 days'), `status` (TEXT: `'ACTIVE' | 'EXPIRED'`)
3. **`appointments`**
   - `id` (UUID PK), `booking_code` (TEXT UNIQUE, e.g. `DKP-1001`), `patient_id` (UUID FK -> patients), `case_id` (UUID FK -> cases), `visit_type` (TEXT: `'NEW_CASE' | 'FOLLOW_UP'`), `slot_start` (TIMESTAMPTZ), `slot_end` (TIMESTAMPTZ), `symptoms` (TEXT), `has_report` (BOOLEAN DEFAULT FALSE), `status` (TEXT: `'PENDING_PAYMENT' | 'CONFIRMED' | 'RESCHEDULED' | 'COMPLETED' | 'EXPIRED'`), `reschedule_count` (INT DEFAULT 0), `razorpay_link_id` (TEXT), `razorpay_payment_id` (TEXT), `amount_inr` (INT), `calendar_event_id` (TEXT), `reminder_24h_sent` (BOOLEAN DEFAULT FALSE), `reminder_5m_sent` (BOOLEAN DEFAULT FALSE), `created_at` (TIMESTAMPTZ)
4. **`bot_sessions`**
   - `phone` (TEXT PK), `current_step` (TEXT), `temp_data` (JSONB), `updated_at` (TIMESTAMPTZ)
5. **`bot_settings`** (Single row `id = 1`)
   - `id` (INT PK DEFAULT 1), `bot_active` (BOOLEAN DEFAULT TRUE), `new_case_fee_inr` (INT DEFAULT 500), `followup_fee_inr` (INT DEFAULT 300), `slot_duration_mins` (INT DEFAULT 15), `clinic_contact_number` (TEXT)
6. **`audit_logs`**
   - `id` (BIGSERIAL PK), `patient_id` (UUID FK -> patients), `entity_id` (UUID), `event_type` (TEXT), `payload` (JSONB), `created_at` (TIMESTAMPTZ)

---

## 4. Admin Dashboard (`/admin`)
Single-doctor CRM interface protected by Supabase Auth (Email/Password login):
1. **KPI Cards:** Today's Calls, Monthly Bookings (`X / 200`), Monthly Revenue (₹ INR), Unbooked Leads Count.
2. **Tab 1 — Appointments:**
   - Filter by Today / Upcoming / Status (`CONFIRMED`, `RESCHEDULED`, `PENDING_PAYMENT`, `COMPLETED`).
   - Show: Time (IST), **Booking ID** (`DKP-1001`), Patient Name, Age/Gender, `New Case` vs `Follow-Up` badge + Case #, Symptoms, `Report in WhatsApp` badge, Reschedule count (`0/2`).
   - Actions: **`Open WhatsApp`** (`https://wa.me/{phone}`), **`Mark Completed`**, **`Retry Reminder`**.
3. **Tab 2 — Leads CRM (Unbooked):**
   - Quick filter tabs: **`Today's Leads`**, **`Today's Follow-up`**, **`Overdue Follow-ups`** (unbooked after 2 nudges or past `follow_up_date`), plus a **List / Pipeline** view toggle.
   - Shows phone, last message time, `nudge_count` (`0/2`, `1/2`, `2/2`), and **`Open WhatsApp`** button.
4. **Patient Drawer (Click any patient in Appointments or Leads):**
   - **Chronological Activity Timeline** (pulled from `audit_logs`: e.g., Lead captured → Paid ₹500 → Rescheduled 1/2 → Call completed).
   - **Private Doctor Notes & Follow-Up Date** input (saves directly to `patients.doctor_notes` and `patients.follow_up_date`).
5. **Tab 3 — Settings & Logs:**
   - **`Pause Bot` Toggle**, editable **`New Case Fee (₹)`**, **`Follow-Up Fee (₹)`**, **`Clinic Contact Number`**, and recent `audit_logs`.

---

## 5. Build Phases
- **Phase 1 (done):** `CLAUDE.md`, `supabase/schema.sql`, `.env.example`, typed helper clients in `src/lib/`.
- **Phase 2 (done):** WhatsApp webhook `src/app/api/webhooks/whatsapp/route.ts` + bot state machine in `src/lib/bot/`.
- **Phase 3 (done):** Razorpay webhook `src/app/api/webhooks/razorpay/route.ts` and 2-minute cron `src/app/api/cron/reminders/route.ts`; logic in `src/lib/jobs/`.
- **Phase 4 (done):** `/admin` dashboard and Leads CRM, `/admin/login`, `/api/admin/retry-reminder`, `src/proxy.ts`.

---

## 6. Implementation Notes (decisions made while building; keep in sync)

### Schema additions beyond Section 3
- `patients.bot_muted`: the bot never replies to or nudges this number (patients who reply STOP, the doctor's personal contacts).
- `bot_settings.working_days`, `work_start`, `work_end` (IST): needed to generate slots. Lunch, leave and holidays are blocked in Google Calendar. **All-day events default to "Free" in Google Calendar; leave must be marked "Busy" or slots will still be offered.**
- `webhook_events`: de-duplicates Meta/Razorpay redeliveries (`claimWebhookEvent` / `releaseWebhookEvent`).
- `case_counters` + `next_case_number()`: `DKP-YYYY-NNNN`, restarting each IST year.
- `booking_code_seq`: `appointments.booking_code` defaults to `DKP-` + next value (starts at 1001). A failed hold skips a number; gaps are expected.

### Where each business rule lives
| Rule | Where |
| --- | --- |
| 4 Lead capture | `capture_lead()` SQL / `captureLead()`; call first for every incoming message, logs `LEAD_CAPTURED` once |
| 5 Welcome menu | `WELCOME_MENU` in `src/lib/botMenus.ts`, sent by `bot/menu.ts` |
| 6 Case rule | `active_case()` SQL / `getActiveCaseId()`: null = NEW_CASE, id = FOLLOW_UP (pass it to `hold_slot`) |
| 7 Date → time picker | `getAvailableDates()` (3 per page, `after` = last key shown) and `getSlotsForDate()` in `googleCalendar.ts`; `dateRows()` / `timeRows()` build the list rows (times come 9 per page + "More times" because WhatsApp lists hold 10 rows) |
| 8 Review card | `REVIEW_BUTTONS`; the bot keeps intake in `bot_sessions.temp_data` so Edit Details loses nothing |
| 9 Slot lock + booking ID | `hold_slot()` SQL: creates the `PENDING_PAYMENT` row (gets `booking_code`), refuses overlaps at the database level; `expire_stale_holds()` releases after 15 min |
| 9 Payment | `createPaymentLink()` (reference = booking code), `confirm_payment()` SQL |
| 10 Reschedule policy | `reschedule_appointment()` SQL returns `LIMIT_REACHED` / `TOO_LATE`; the bot then sends the exact policy text with `clinic_contact_number` |
| View My Appointment | `getCurrentAppointment()` in `supabase.ts` |
| Drawer timeline | `audit_logs.patient_id`; SQL functions and `logEvent(type, payload, { patientId, entityId })` fill it |

- **Case numbers are issued on payment, not at intake.** `confirm_payment()` opens the case, so abandoned bookings don't burn case numbers. The visit type and fee are decided at intake with `active_case()`.
- A payment that lands after its hold lapsed and the slot was taken returns `NEEDS_NEW_SLOT`: money and case are recorded, the patient picks a new slot via `reschedule_appointment()` (not counted as a reschedule).
- Slot times shown to patients are always followed by "IST". Minimum notice for a slot is 30 minutes; booking horizon is 60 days.

### Bot (Phase 2): `src/lib/bot/`
| File | Role |
| --- | --- |
| `router.ts` | `handleMessage()`: lead capture → pause check → muted check → session → dispatch. Never throws; errors go to `audit_logs` as `BOT_ERROR` and the patient gets an apology |
| `store.ts` | The only file the bot uses to reach the database (faked in `tests/fakeStore.ts`) |
| `menu.ts` | Welcome menu, View My Appointment, Not Now, reports sent outside a booking |
| `intake.ts` | Case check (Path A follow-up / Path B new case) and the `ASK_*` steps |
| `picker.ts` | Two-step date → time picker for booking and rescheduling |
| `review.ts` | Review card, Confirm & Pay (hold + Razorpay link) |
| `reschedule.ts` | Reschedule guardrails and completion |
| `messages.ts` | Every patient-facing sentence |
| `templates.ts` | Meta template names |

- Steps: `CONFIRM_FOLLOWUP`, `ASK_NAME`, `ASK_AGE`, `ASK_GENDER`, `ASK_SYMPTOMS`, `ASK_REPORT`, `PICK_DATE`, `PICK_TIME`, `REVIEW_BOOKING`, `RESCHEDULE_PICK_DATE`, `RESCHEDULE_PICK_TIME`, and `PROCESSING` (set by `claimStep()` while Confirm & Pay or a reschedule runs, so a double tap can't run it twice).
- Button ids: `BTN_BOOK`, `BTN_VIEW`, `BTN_RESCHEDULE`, `BTN_CONFIRM_FOLLOWUP`, `BTN_NOT_NOW`, `BTN_GENDER_M`, `BTN_GENDER_F`, `BTN_SKIP_REPORT`, `BTN_CONFIRM_PAY`, `BTN_EDIT_DETAILS`. List row ids: `DATE:<yyyy-mm-dd>`, `MORE_DATES`, `SLOT:<ISO start>`, `MORE_TIMES:<date>:<page>`.
- Menu buttons (`BTN_BOOK`, `BTN_VIEW`, `BTN_RESCHEDULE`, `BTN_NOT_NOW`) work from any step, even when tapped on an old message. Typed `Hi` / `Hello` / `Menu` / `Book Appointment` reset to the welcome menu; typed `reschedule` starts a reschedule. A session idle for 24 h is forgotten.
- The webhook answers 200 straight away and processes messages in `after()`; each message id is handled once (`webhook_events`). Invalid signatures get 401. Without `WHATSAPP_APP_SECRET` the check is skipped only when `NODE_ENV` is not `production`.
- Lead capture runs even while the bot is paused (rule 4 says "regardless").
- **Opt-out:** a typed `STOP` / `UNSUBSCRIBE` sets `patients.bot_muted`, clears the session, logs `PATIENT_OPTED_OUT` and confirms once; the bot then stays silent and sends no nudges. `START` / `UNSTOP` / `SUBSCRIBE` turns it back on (`PATIENT_OPTED_IN`). Both work while the bot is paused. Booking confirmations and pre-call reminders for paid appointments are still sent. The public privacy policy (`/privacy`, used as the Meta app's Privacy Policy URL) promises exactly this, so keep the two in step.
- Not Now marks `DROPPED_OFF` only if the patient has no upcoming appointment.
- A patient's own unpaid hold never blocks them from picking a slot (`getBookedIntervals(now, patientId)`); `hold_slot()` releases it and the bot cancels its Razorpay link.
- The Razorpay link expires after 16 minutes, not 15: Razorpay refuses anything under 15 minutes from when it receives the request. The slot hold is still 15 minutes.
- Reschedule with no `calendar_event_id` (events are created by the Phase 3 Razorpay webhook) logs `CALENDAR_UPDATE_SKIPPED`.

### Payments and cron (Phase 3): `src/lib/jobs/`
| File | Role |
| --- | --- |
| `store.ts` | The only file the webhook and cron use to reach the database (faked in `tests/jobs.test.ts`) |
| `payment.ts` | `recordPayment()` (calls `confirm_payment()`), `afterPayment()`, `finishConfirmedBooking()` (calendar event + confirmation) |
| `reminders.ts` | `runReminderJobs()`: expire holds, 2–5 min reminder, nudges; each task in its own try/catch |
| `notify.ts` | Confirmation, late-payment, reminder and nudge messages (template first, plain fallback where the 24-hour window allows) |

- **Razorpay webhook:** signature checked (400 if wrong). Only `payment_link.paid` is processed. `confirm_payment()` runs **before** the 200, all in one transaction: case opened (or the patient's active case reused: one active case per patient), payment id stored, slot `CONFIRMED`, patient `BOOKED` with `nudge_count = 0`, `PAYMENT_CONFIRMED` logged. A database error returns 500 so Razorpay retries. Calendar event and `booking_confirmed_dr_khyati` run after the answer (`after()`); failures log `POST_PAYMENT_ERROR` with `stage` (`calendar` / `whatsapp` / `load`). Repeat deliveries return `ALREADY_PROCESSED` and send nothing.
- **Late payment** (`NEEDS_NEW_SLOT`: paid after the 15-minute hold lapsed and the slot was taken): money and case are recorded, the patient gets a **Pick New Slot** button (id `BTN_RESCHEDULE`). The reschedule flow sees the paid, unslotted appointment, lets them pick a slot (not counted as a reschedule), then runs `finishConfirmedBooking()`.
- **Cron SQL:** `expire_stale_holds()` logs `SLOT_HOLD_EXPIRED` and sets `DROPPED_OFF` (unless the patient has an upcoming appointment or a newer hold), and it runs inside every booking too. `claim_due_reminders()` and `claim_due_nudges()` find **and mark** due rows in one statement, so overlapping runs never double-send. A failed reminder is un-marked (retried next run / by Retry Reminder); a failed nudge stays counted (no spam retries).
- **Nudge rules** (`claim_due_nudges()`): `NEW_LEAD`/`DROPPED_OFF`, not muted, no upcoming appointment, last message over 2 h ago. Nudge 1: last message under 23 h ago. Nudge 2: 24 h after nudge 1. Never a third. Skipped while the bot is paused; pre-call reminders are still sent (paid patients).
- **The 24-hour reminder** (`reminder_24h_sent`) is in the schema but not in the v2 cron task list, so it is not sent.

### Scheduling the cron (Vercel Hobby cannot)
Vercel's free plan allows cron jobs once a day, and a `vercel.json` with `*/2 * * * *` **fails to deploy** on Hobby, so this project has no `vercel.json`. Use one of:
1. **cron-job.org (free):** new job → URL `https://YOUR-DOMAIN/api/cron/reminders`, every 2 minutes, method GET, header `Authorization: Bearer <CRON_SECRET>`.
2. **Vercel Pro:** add `vercel.json` with `{"crons":[{"path":"/api/cron/reminders","schedule":"*/2 * * * *"}]}`; Vercel sends the bearer header itself when `CRON_SECRET` is set.

### Admin dashboard (Phase 4)
| Path | Role |
| --- | --- |
| `src/proxy.ts` | Refreshes the Supabase login cookie; `/admin/*` → redirect to `/admin/login`, `/api/admin/*` → 401, unless signed in as `ADMIN_EMAIL` |
| `src/app/admin/page.tsx` | Static skeleton + `<Suspense>`; inside it `getAdmin()` then `loadDashboard()` (required by `cacheComponents`: cookie reads must sit inside Suspense) |
| `src/app/admin/login/` | Email + password sign-in (server action `login`, which also refuses any account other than `ADMIN_EMAIL`) |
| `src/app/admin/actions.ts` | Server actions: `login`, `logout`, `markCompleted`, `getPatientDetails`, `saveNotes`, `toggleBot`, `saveSettings`, `getAuditLogs`. Each calls `getAdmin()` itself |
| `src/app/api/admin/booking-fees/route.ts` | `GET` current fees; `PUT`/`PATCH {new_case_fee_inr?, followup_fee_inr?}` sets either or both (whole ₹1–₹100000). Logs `BOOKING_FEES_UPDATED` with before/after |
| `src/app/api/admin/retry-reminder/route.ts` | `POST {appointment_id}`: re-sends `appointment_ready_5min`, logs `MANUAL_REMINDER_RETRIED` (or `MANUAL_REMINDER_FAILED`) |
| `src/app/admin/_components/` | `Dashboard` (header, tabs, toast), `KpiBar`, `AppointmentsTab`, `LeadsTab`, `PatientDrawer`, `SettingsTab`, `ui.tsx` |
| `src/lib/admin/data.ts` | Server-only reads/writes (uncached: always live) |
| `src/lib/admin/filters.ts`, `events.ts`, `validate.ts` | Pure list filters, audit-event sentences, form validation (unit tested) |

- **KPIs** come from `admin_kpis()` SQL with IST boundaries. Today's Calls = CONFIRMED + RESCHEDULED starting today. Monthly Bookings = CONFIRMED + RESCHEDULED + COMPLETED with a slot this month, shown against `MONTHLY_BOOKING_TARGET = 200` (`KpiBar.tsx`). Revenue = paid appointments booked this month (booking time is within 15 min of payment). Unbooked = NEW_LEAD + DROPPED_OFF.
- **Appointments** list loads the last 30 days and everything upcoming. Unpaid expired holds are hidden unless the status filter is `EXPIRED`; paid-but-unslotted ones show as "Paid · needs new slot". Search matches name, phone digits or booking ID.
- **Leads**: Today's Leads = unbooked and created or messaged today (IST). Today's Follow-up = `follow_up_date` today (any patient, so a booked patient's follow-up shows too). Overdue = unbooked with 2 nudges, or `follow_up_date` in the past. All = unbooked. Pipeline: New Lead (no nudge) → Nudge 1–2 Sent → Overdue / Manual Follow-up (overdue or has a follow-up date).
- **Booking fees** live in `bot_settings.new_case_fee_inr` / `followup_fee_inr` and are set from Settings › Booking fees (or the API above); both use `updateBookingFees()` in `src/lib/admin/data.ts`. The bot reads them on every message. A patient's fee is fixed when they pick a time slot (`temp_data.amount_inr`), so the review card, payment link and `appointments.amount_inr` always agree even if the fee changes mid-booking. Clinic settings (slot length, contact number) are a separate form.
- Doctor notes are never written to `audit_logs`; saving logs only `DOCTOR_NOTES_UPDATED` with the follow-up date.
- Mark Completed works on CONFIRMED / RESCHEDULED only. It does not change `lead_status` (`RETURNING` is still unused).

### Auth
- `src/lib/supabase.ts` is server-only: `db()` is the service-role client and bypasses RLS.
- `src/lib/supabase-auth.ts`: `authClient()` (cookie-based) and `getAdmin()`, which verifies the session with Supabase and accepts only `ADMIN_EMAIL`. Every `/admin` page, server action and `/api/admin` route calls it before `db()`; the proxy is a second layer, not the only one.
- `src/lib/supabase-browser.ts` is not used: sign-in happens in a server action, so no Supabase key or session logic runs in the browser.
- Create the doctor's account in Supabase (Authentication → Users → Add user) and **turn off public sign-ups** (Authentication → Sign In / Providers → "Allow new users to sign up"). Other accounts are refused anyway, but there is no reason to allow them.

### WhatsApp templates (create in WhatsApp Manager before go-live)
Messages outside the 24-hour window must be approved templates: nudge 2 (24 h), 24 h reminder, 2–5 min pre-call reminder, and booking confirmation if sent late. Templates with a Reschedule quick-reply button use payload `BTN_RESCHEDULE`. Language: `WHATSAPP_TEMPLATE_LANGUAGE` (default `en`).

All names are in `src/lib/templates.ts`. Create them as **Utility** templates (nudge: Marketing).

| Template | Sent when | Body parameters | Buttons |
| --- | --- | --- | --- |
| `booking_confirmed_dr_khyati` | Payment confirmed (falls back to a plain message + Reschedule button) | {{1}} name, {{2}} booking ID `DKP-1001`, {{3}} case ID `DKP-2026-0001`, {{4}} `Mon, 21 Dec, 10:00 AM IST` | Quick reply **Reschedule** (payload `BTN_RESCHEDULE` is sent) — required |
| `booking_rescheduled_dr_khyati` | After a reschedule (falls back to plain text) | {{1}} name, {{2}} booking ID, {{3}} new date and time | none |
| `appointment_ready_5min` | 2–5 min before the call | {{1}} name, {{2}} time, e.g. `10:00 AM IST` | none |
| `health_nudge_followup` | Nudge 2, 24 h after nudge 1 | {{1}} name (or `there` if not given yet) | optional quick reply **Book Now** (handled by its text) |

Nudge 1 is not a template: it is sent inside the 24-hour window as buttons **Book Now** (`BTN_BOOK`) / **Maybe Later** (`BTN_NOT_NOW`).
Template quick-reply taps without a payload arrive as the button's text; `router.ts` maps "Reschedule", "Pick New Slot", "Book Now", "Book Appointment", "Maybe Later" and "Not Now".

### Audit events written so far
Phase 3: `SLOT_HOLD_EXPIRED` (SQL), `REMINDER_5M_SENT`, `REMINDER_5M_FAILED`, `HEALTH_NUDGE_1_SENT` / `_FAILED`, `HEALTH_NUDGE_2_SENT` / `_FAILED`, `POST_PAYMENT_ERROR`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_UNKNOWN_APPOINTMENT`, `PAYMENT_WEBHOOK_IGNORED`, `PAYMENT_RECORD_FAILED`, `CRON_ERROR`.
Phase 2: `LEAD_CAPTURED`, `LEAD_DROPPED_OFF`, `REPORT_RECEIVED`, `PAYMENT_LINK_SENT`, `PAYMENT_LINK_FAILED`, `PAYMENT_LINK_CANCEL_FAILED`, `PAYMENT_CONFIRMED` / `PAYMENT_NEEDS_NEW_SLOT` / `PAYMENT_ALREADY_PROCESSED` (SQL), `APPOINTMENT_RESCHEDULED` / `APPOINTMENT_SLOT_ASSIGNED` (SQL), `RESCHEDULE_BLOCKED`, `RESCHEDULE_FAILED`, `CALENDAR_UPDATE_FAILED`, `CALENDAR_UPDATE_SKIPPED`, `TEMPLATE_SEND_FAILED`, `BOT_ERROR`, `WEBHOOK_ERROR`. All carry `patient_id` except `WEBHOOK_ERROR`, `CRON_ERROR` and the payment events that cannot be matched to an appointment.
