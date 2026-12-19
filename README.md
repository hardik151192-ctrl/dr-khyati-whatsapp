# Dr. Khyati Patel: WhatsApp consultations

Built in phases. **Phase 1** is the database and helper clients. **Phase 2** is the WhatsApp
bot: `/api/webhooks/whatsapp` and the conversation in `src/lib/bot/`. **Phase 3** is payment
confirmation (`/api/webhooks/razorpay`) and the 2-minute job (`/api/cron/reminders`).
**Phase 4** is the doctor's dashboard at `/admin`. The full
specification and build notes are in `CLAUDE.md`.

If you ran the earlier Phase 1 `schema.sql` in Supabase, nothing has real data yet: drop the
`public` tables (or start a fresh project) and run the new file once.

## Set up

1. `npm install`
2. Create a Supabase project, open SQL Editor, paste `supabase/schema.sql`, and run it once.
3. Copy `.env.example` to `.env.local` and fill it in. Each value has a note on where to find it.
4. Google: create a service account, enable the Calendar API, and share the doctor's
   calendar with the service account's email ("Make changes to events").
5. Meta: in the app's WhatsApp > Configuration, set the callback URL to
   `https://YOUR-DOMAIN/api/webhooks/whatsapp`, the verify token to `WHATSAPP_VERIFY_TOKEN`,
   and subscribe to the `messages` field.
6. In WhatsApp Manager, submit the 4 templates listed in `CLAUDE.md`.
7. Razorpay Dashboard > Webhooks: URL `https://YOUR-DOMAIN/api/webhooks/razorpay`, event
   `payment_link.paid`, and a secret that you also put in `RAZORPAY_WEBHOOK_SECRET`.
8. Supabase > Authentication > Users > **Add user** with the doctor's email and a strong
   password; put the same email in `ADMIN_EMAIL`. Then turn off "Allow new users to sign up".
   Sign in at `https://YOUR-DOMAIN/admin`.
9. Schedule `GET https://YOUR-DOMAIN/api/cron/reminders` every 2 minutes with header
   `Authorization: Bearer <CRON_SECRET>`, e.g. on cron-job.org (Vercel's free plan cannot; see `CLAUDE.md`).

## Check

    npm test           # schema rules and clients; needs no accounts or keys
    npm run typecheck
    npm run build

## Layout

| Path | Purpose |
| --- | --- |
| `supabase/schema.sql` | Tables, booking codes, lead capture, case rule, slot lock, payment and reschedule functions |
| `CLAUDE.md` | Full v2 specification and implementation notes |
| `src/lib/supabase.ts` | Server (service-role) database access: leads, cases, booked slots, current appointment, audit log, duplicate-webhook check |
| `src/lib/supabase-browser.ts` | Browser client for the admin login |
| `src/lib/supabase-auth.ts` | Server check that the signed-in user is `ADMIN_EMAIL` |
| `src/lib/botMenus.ts` | Button ids and labels, date and time picker rows |
| `src/app/api/webhooks/whatsapp/route.ts` | Meta webhook: verification, signature check, 200 then process |
| `src/lib/bot/` | Conversation state machine (see `CLAUDE.md` for each file) |
| `src/app/api/webhooks/razorpay/route.ts` | Payment webhook: record payment, then calendar event and confirmation |
| `src/app/api/cron/reminders/route.ts` | 2-minute job: expire holds, pre-call reminder, health nudges |
| `src/lib/jobs/` | Payment and cron logic |
| `src/lib/templates.ts` | WhatsApp template names |
| `src/proxy.ts` | Sends signed-out visitors of `/admin` to the login page; 401 for `/api/admin` |
| `src/app/admin/` | Dashboard page, login page, server actions, UI components |
| `src/app/api/admin/booking-fees/route.ts` | Read or set the New Case and Follow-Up fees (doctor only) |
| `src/app/api/admin/retry-reminder/route.ts` | Re-send the 5-minute reminder from the dashboard |
| `src/lib/admin/` | Dashboard data access, filters, event descriptions, validation |
| `src/lib/whatsapp.ts` | Verify and read webhooks; send text, buttons, lists, templates |
| `src/lib/razorpay.ts` | Payment links, webhook verification |
| `src/lib/googleCalendar.ts` | Busy times, events, two-step date then time picker |
| `src/lib/time.ts` | IST dates and times |
