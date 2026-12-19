-- Dr. Khyati Patel: WhatsApp consultation and retention automation
-- Run once in a new Supabase project: SQL Editor > paste > Run.
-- Timestamps are stored as TIMESTAMPTZ; the app displays them in Asia/Kolkata.

begin;

-- ---------------------------------------------------------------------------
-- Tables from the spec
-- ---------------------------------------------------------------------------

create table public.patients (
  id              uuid primary key default gen_random_uuid(),
  phone           text not null unique check (phone ~ '^[1-9][0-9]{7,14}$'), -- 919876543210, no "+"
  full_name       text,
  age             int check (age between 0 and 120),
  gender          text check (gender in ('M', 'F')),
  lead_status     text not null default 'NEW_LEAD'
                  check (lead_status in ('NEW_LEAD', 'DROPPED_OFF', 'BOOKED', 'RETURNING')),
  nudge_count     int not null default 0 check (nudge_count >= 0),
  follow_up_date  date,  -- set by the doctor in the patient drawer (IST date)
  doctor_notes    text,  -- private; never sent to the patient
  last_message_at timestamptz,
  last_nudge_at   timestamptz,
  -- Addition: true = the bot never replies to or nudges this number.
  -- For patients who reply STOP, and for the doctor's personal contacts.
  bot_muted       boolean not null default false,
  created_at      timestamptz not null default now()
);

create index patients_leads_idx on public.patients (last_message_at)
  where lead_status in ('NEW_LEAD', 'DROPPED_OFF');
create index patients_follow_up_idx on public.patients (follow_up_date)
  where follow_up_date is not null;

create table public.cases (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references public.patients (id),
  case_number text not null unique,
  opened_at   timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '365 days',
  status      text not null default 'ACTIVE' check (status in ('ACTIVE', 'EXPIRED'))
);

create index cases_patient_idx on public.cases (patient_id);
create unique index cases_one_active_per_patient on public.cases (patient_id)
  where status = 'ACTIVE';

-- Booking IDs patients see: DKP-1001, DKP-1002 ... A sequence never hands out
-- the same number twice, even under concurrent bookings. Numbers used by a
-- failed hold are skipped, so there can be gaps.
create sequence public.booking_code_seq start with 1001;

create table public.appointments (
  id                  uuid primary key default gen_random_uuid(),
  booking_code        text not null unique
                      default 'DKP-' || nextval('public.booking_code_seq'),
  patient_id          uuid not null references public.patients (id),
  case_id             uuid references public.cases (id), -- null for NEW_CASE until paid
  visit_type          text not null check (visit_type in ('NEW_CASE', 'FOLLOW_UP')),
  slot_start          timestamptz not null,
  slot_end            timestamptz not null,
  symptoms            text,
  has_report          boolean not null default false,
  status              text not null default 'PENDING_PAYMENT'
                      check (status in ('PENDING_PAYMENT', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'EXPIRED')),
  reschedule_count    int not null default 0 check (reschedule_count between 0 and 2),
  razorpay_link_id    text unique,
  razorpay_payment_id text unique,
  amount_inr          int not null check (amount_inr > 0), -- whole rupees
  calendar_event_id   text,
  reminder_24h_sent   boolean not null default false,
  reminder_5m_sent    boolean not null default false,
  created_at          timestamptz not null default now(),

  check (slot_end > slot_start),
  check (visit_type <> 'FOLLOW_UP' or case_id is not null),

  -- The slot lock. Postgres itself refuses two live appointments that overlap,
  -- even when two patients tap the same slot at the same instant.
  constraint appointments_no_overlap
    exclude using gist (tstzrange(slot_start, slot_end) with &&)
    where (status in ('PENDING_PAYMENT', 'CONFIRMED', 'RESCHEDULED'))
);

create index appointments_patient_idx on public.appointments (patient_id, slot_start desc);
create index appointments_status_slot_idx on public.appointments (status, slot_start);

create table public.bot_sessions (
  phone        text primary key,
  current_step text,
  temp_data    jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now()
);

create table public.bot_settings (
  id                    int primary key default 1 check (id = 1),
  bot_active            boolean not null default true,
  new_case_fee_inr      int not null default 500 check (new_case_fee_inr > 0),
  followup_fee_inr      int not null default 300 check (followup_fee_inr > 0),
  slot_duration_mins    int not null default 15 check (slot_duration_mins between 5 and 120),
  clinic_contact_number text,
  -- Additions: the spec does not say when the doctor works, and slots cannot be
  -- generated without it. Lunch and leave are blocked out in Google Calendar.
  working_days          int[] not null default '{1,2,3,4,5,6}' -- 0 = Sunday ... 6 = Saturday
                        check (cardinality(working_days) > 0 and working_days <@ '{0,1,2,3,4,5,6}'::int[]),
  work_start            time not null default '10:00', -- IST
  work_end              time not null default '18:00', -- IST
  check (work_end > work_start)
);

insert into public.bot_settings (id) values (1);

create table public.audit_logs (
  id         bigserial primary key,
  patient_id uuid references public.patients (id), -- drives the patient drawer timeline
  entity_id  uuid,                                 -- appointment or case the event is about
  event_type text not null,
  payload    jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_patient_idx on public.audit_logs (patient_id, created_at);

-- ---------------------------------------------------------------------------
-- Supporting tables (additions)
-- ---------------------------------------------------------------------------

-- Meta and Razorpay both redeliver webhooks. Insert the event id here first;
-- a primary-key conflict means it was already handled.
create table public.webhook_events (
  source      text not null check (source in ('whatsapp', 'razorpay')),
  event_id    text not null,
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);

create table public.case_counters (
  year        int primary key,
  last_number int not null
);

-- ---------------------------------------------------------------------------
-- Functions: the multi-step changes that must be all-or-nothing
-- ---------------------------------------------------------------------------

-- DKP-2026-0001, DKP-2026-0002 ... restarts each IST calendar year.
create function public.next_case_number() returns text
language plpgsql set search_path = '' as $$
declare
  v_year int := extract(year from now() at time zone 'Asia/Kolkata');
  v_num  int;
begin
  insert into public.case_counters as c (year, last_number) values (v_year, 1)
  on conflict (year) do update set last_number = c.last_number + 1
  returning last_number into v_num;
  -- greatest() stops lpad from truncating numbers above 9999
  return format('DKP-%s-%s', v_year, lpad(v_num::text, greatest(4, length(v_num::text)), '0'));
end $$;

-- Business rule 4: every number that messages becomes a lead at once.
-- Refreshes last_message_at for known numbers; logs LEAD_CAPTURED only the first time.
-- p_profile_name is the WhatsApp display name, kept in the log only: it is not
-- the patient's real name, which intake asks for.
create function public.capture_lead(p_phone text, p_profile_name text default null)
returns table (patient_id uuid, is_new boolean)
language plpgsql set search_path = '' as $$
declare
  v_id  uuid;
  v_new boolean;
begin
  insert into public.patients as p (phone, last_message_at) values (p_phone, now())
  on conflict (phone) do update set last_message_at = now()
  returning p.id, (p.xmax = 0) into v_id, v_new; -- xmax = 0 only for a fresh insert

  if v_new then
    insert into public.audit_logs (patient_id, entity_id, event_type, payload)
    values (v_id, v_id, 'LEAD_CAPTURED', jsonb_build_object('profile_name', p_profile_name));
  end if;

  return query select v_id, v_new;
end $$;

-- Business rule 6: the patient's case if it is less than 365 days old, else NULL
-- (and the old case is marked EXPIRED). NULL means NEW_CASE: full intake and
-- new_case_fee_inr. A case id means FOLLOW_UP: pass it to hold_slot.
create function public.active_case(p_patient_id uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  update public.cases set status = 'EXPIRED'
  where patient_id = p_patient_id and status = 'ACTIVE' and expires_at <= now();
  select id into v_id from public.cases where patient_id = p_patient_id and status = 'ACTIVE';
  return v_id;
end $$;

-- Bookings run one at a time. Without this, two simultaneous requests for a slot
-- can deadlock on the overlap check and one patient would see an error instead of
-- "slot taken". Each call takes milliseconds, so nobody waits noticeably.
create function public.lock_schedule() returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(20260001);
$$;

-- Releases unpaid holds older than 15 minutes (business rule 9). Returns how
-- many were released. Each one is logged as SLOT_HOLD_EXPIRED, and the patient
-- becomes DROPPED_OFF (so the nudges start) unless they still have an upcoming
-- confirmed appointment or a newer hold. Runs from the cron and from every
-- booking, so the log is complete whichever gets there first.
create function public.expire_stale_holds() returns int
language plpgsql set search_path = '' as $$
declare v_count int;
begin
  with expired as (
    update public.appointments set status = 'EXPIRED'
    where id in (
      select id from public.appointments
      where status = 'PENDING_PAYMENT' and created_at < now() - interval '15 minutes'
      for update skip locked
    )
    returning id, patient_id, booking_code, slot_start, amount_inr
  ), logged as (
    insert into public.audit_logs (patient_id, entity_id, event_type, payload)
    select patient_id, id, 'SLOT_HOLD_EXPIRED',
           jsonb_build_object('booking_code', booking_code, 'slot_start', slot_start, 'amount_inr', amount_inr)
    from expired
  ), dropped as (
    -- Sees the table as it was before this statement: the expiring holds are
    -- old, so only other live bookings or fresh holds keep a patient BOOKED.
    update public.patients p set lead_status = 'DROPPED_OFF'
    where p.id in (select patient_id from expired)
      and not exists (
        select 1 from public.appointments a
        where a.patient_id = p.id
          and (   (a.status in ('CONFIRMED', 'RESCHEDULED') and a.slot_end > now())
               or (a.status = 'PENDING_PAYMENT' and a.created_at >= now() - interval '15 minutes'))
      )
  )
  select count(*) into v_count from expired;
  return v_count;
end $$;

-- Business rule 12: appointments starting 2 to 5 minutes from now that have
-- not had their pre-call reminder. Marks them sent before returning them, so
-- overlapping cron runs never send twice; on a failed send the app sets
-- reminder_5m_sent back to false.
create function public.claim_due_reminders(p_limit int default 50)
returns table (appointment_id uuid, patient_id uuid, phone text, full_name text,
               booking_code text, slot_start timestamptz)
language sql set search_path = '' as $$
  with due as (
    select a.id from public.appointments a
    where a.status in ('CONFIRMED', 'RESCHEDULED')
      and not a.reminder_5m_sent
      and a.slot_start between now() + interval '2 minutes' and now() + interval '5 minutes'
    order by a.slot_start
    limit p_limit
    for update skip locked
  )
  update public.appointments a set reminder_5m_sent = true
  from due, public.patients p
  where a.id = due.id and p.id = a.patient_id
  returning a.id, a.patient_id, p.phone, p.full_name, a.booking_code, a.slot_start;
$$;

-- Business rule 11: unbooked leads due a health nudge, at most 2 each.
--   Nudge 1: last message 2 to 23 hours ago (inside WhatsApp's 24-hour window,
--            so a normal interactive message is allowed).
--   Nudge 2: 24 hours after nudge 1, as an approved template.
-- Skips muted numbers, patients with an upcoming appointment, and anyone who
-- wrote in the last 2 hours (they are mid-conversation). Counts the nudge
-- before returning it, so overlapping cron runs never nudge twice.
create function public.claim_due_nudges(p_limit int default 50)
returns table (patient_id uuid, phone text, full_name text, nudge_number int)
language sql set search_path = '' as $$
  with due as (
    select p.id, p.nudge_count + 1 as n
    from public.patients p
    where p.lead_status in ('NEW_LEAD', 'DROPPED_OFF')
      and not p.bot_muted
      and p.last_message_at < now() - interval '2 hours'
      and (   (p.nudge_count = 0 and p.last_message_at > now() - interval '23 hours')
           or (p.nudge_count = 1 and p.last_nudge_at < now() - interval '24 hours'))
      and not exists (
        select 1 from public.appointments a
        where a.patient_id = p.id and a.status in ('CONFIRMED', 'RESCHEDULED') and a.slot_end > now()
      )
    order by p.last_message_at
    limit p_limit
    for update skip locked
  )
  update public.patients p set nudge_count = due.n, last_nudge_at = now()
  from due
  where p.id = due.id
  returning p.id, p.phone, p.full_name, due.n;
$$;

-- Holds a slot for 15 minutes. Returns the new appointment id, or NULL if the
-- slot is already taken. A patient holds one slot at a time, so choosing
-- another releases the first.
create function public.hold_slot(
  p_patient_id uuid,
  p_case_id    uuid,
  p_visit_type text,
  p_slot_start timestamptz,
  p_slot_end   timestamptz,
  p_symptoms   text,
  p_has_report boolean,
  p_amount_inr int
) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  if p_slot_start <= now() then
    return null;
  end if;

  perform public.lock_schedule();
  perform public.expire_stale_holds();

  begin
    update public.appointments set status = 'EXPIRED'
    where patient_id = p_patient_id and status = 'PENDING_PAYMENT';

    insert into public.appointments
      (patient_id, case_id, visit_type, slot_start, slot_end, symptoms, has_report, amount_inr)
    values
      (p_patient_id, p_case_id, p_visit_type, p_slot_start, p_slot_end, p_symptoms, p_has_report, p_amount_inr)
    returning id into v_id;
  exception when exclusion_violation then
    return null; -- also undoes the release above, so the earlier hold survives
  end;

  return v_id;
end $$;

-- Records a successful payment. Safe to call again for the same payment.
--   CONFIRMED          slot confirmed
--   ALREADY_PROCESSED  this appointment was already paid; do nothing
--   NEEDS_NEW_SLOT     paid after the hold lapsed and the slot is gone. The money
--                      and case are recorded; ask the patient to pick another slot
--                      and call reschedule_appointment (it will not count as one).
--   NOT_FOUND          unknown appointment id
create function public.confirm_payment(
  p_appointment_id uuid,
  p_payment_id     text
) returns text
language plpgsql set search_path = '' as $$
declare
  v_appt    public.appointments;
  v_case_id uuid;
  v_result  text := 'CONFIRMED';
begin
  perform public.lock_schedule();
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    return 'NOT_FOUND';
  end if;
  if v_appt.razorpay_payment_id is not null then
    return 'ALREADY_PROCESSED';
  end if;

  perform public.expire_stale_holds();

  v_case_id := v_appt.case_id;
  if v_case_id is null then
    update public.cases set status = 'EXPIRED'
    where patient_id = v_appt.patient_id and status = 'ACTIVE' and expires_at <= now();

    select id into v_case_id from public.cases
    where patient_id = v_appt.patient_id and status = 'ACTIVE';

    if v_case_id is null then
      insert into public.cases (patient_id, case_number)
      values (v_appt.patient_id, public.next_case_number())
      returning id into v_case_id;
    end if;
  end if;

  update public.appointments
  set razorpay_payment_id = p_payment_id, case_id = v_case_id
  where id = p_appointment_id;

  if v_appt.slot_start <= now() then
    v_result := 'NEEDS_NEW_SLOT';
  else
    begin
      update public.appointments set status = 'CONFIRMED' where id = p_appointment_id;
    exception when exclusion_violation then
      v_result := 'NEEDS_NEW_SLOT';
    end;
  end if;

  if v_result = 'NEEDS_NEW_SLOT' then
    update public.appointments set status = 'EXPIRED' where id = p_appointment_id;
  end if;

  update public.patients set lead_status = 'BOOKED', nudge_count = 0
  where id = v_appt.patient_id;

  insert into public.audit_logs (patient_id, entity_id, event_type, payload)
  values (v_appt.patient_id, p_appointment_id, 'PAYMENT_' || v_result,
          jsonb_build_object('payment_id', p_payment_id, 'case_id', v_case_id,
                             'booking_code', v_appt.booking_code, 'amount_inr', v_appt.amount_inr));

  return v_result;
end $$;

-- Moves a paid appointment, enforcing the clinic policy.
--   OK | LIMIT_REACHED | TOO_LATE | SLOT_TAKEN | NOT_ALLOWED
create function public.reschedule_appointment(
  p_appointment_id uuid,
  p_slot_start     timestamptz,
  p_slot_end       timestamptz
) returns text
language plpgsql set search_path = '' as $$
declare
  v_appt       public.appointments;
  v_first_slot boolean; -- paid, but never received a slot (NEEDS_NEW_SLOT)
begin
  perform public.lock_schedule();
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found or v_appt.razorpay_payment_id is null or v_appt.status = 'COMPLETED' then
    return 'NOT_ALLOWED';
  end if;

  v_first_slot := v_appt.status = 'EXPIRED';

  if not v_first_slot then
    if v_appt.reschedule_count >= 2 then
      return 'LIMIT_REACHED';
    end if;
    if v_appt.slot_start <= now() + interval '2 hours' then
      return 'TOO_LATE';
    end if;
  end if;

  if p_slot_start <= now() then
    return 'SLOT_TAKEN';
  end if;

  perform public.expire_stale_holds();

  begin
    update public.appointments
    set slot_start        = p_slot_start,
        slot_end          = p_slot_end,
        status            = case when v_first_slot then 'CONFIRMED' else 'RESCHEDULED' end,
        reschedule_count  = reschedule_count + case when v_first_slot then 0 else 1 end,
        reminder_24h_sent = false,
        reminder_5m_sent  = false
    where id = p_appointment_id;
  exception when exclusion_violation then
    return 'SLOT_TAKEN';
  end;

  insert into public.audit_logs (patient_id, entity_id, event_type, payload)
  values (v_appt.patient_id, p_appointment_id,
          case when v_first_slot then 'APPOINTMENT_SLOT_ASSIGNED' else 'APPOINTMENT_RESCHEDULED' end,
          jsonb_build_object('from', v_appt.slot_start, 'to', p_slot_start,
                             'booking_code', v_appt.booking_code,
                             'reschedule_count', v_appt.reschedule_count
                               + case when v_first_slot then 0 else 1 end));

  return 'OK';
end $$;

-- Admin dashboard KPI cards, with IST day and month boundaries.
--   todays_calls        CONFIRMED + RESCHEDULED appointments starting today (IST)
--   monthly_bookings    CONFIRMED + RESCHEDULED + COMPLETED appointments whose slot is this IST month
--   monthly_revenue_inr payments taken this IST month (by booking time, which is
--                       within 15 minutes of payment), including late payments
--                       still waiting for a new slot
--   unbooked_leads      NEW_LEAD + DROPPED_OFF patients
create function public.admin_kpis(p_now timestamptz default now())
returns table (todays_calls int, monthly_bookings int, monthly_revenue_inr bigint, unbooked_leads int)
language sql stable set search_path = '' as $$
  with b as (
    select (date_trunc('day', p_now at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata' as day_start,
           (date_trunc('day', p_now at time zone 'Asia/Kolkata') + interval '1 day') at time zone 'Asia/Kolkata' as day_end,
           (date_trunc('month', p_now at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata' as month_start,
           (date_trunc('month', p_now at time zone 'Asia/Kolkata') + interval '1 month') at time zone 'Asia/Kolkata' as month_end
  )
  select
    (select count(*)::int from public.appointments a, b
      where a.status in ('CONFIRMED', 'RESCHEDULED') and a.slot_start >= b.day_start and a.slot_start < b.day_end),
    (select count(*)::int from public.appointments a, b
      where a.status in ('CONFIRMED', 'RESCHEDULED', 'COMPLETED')
        and a.slot_start >= b.month_start and a.slot_start < b.month_end),
    (select coalesce(sum(a.amount_inr), 0)::bigint from public.appointments a, b
      where a.razorpay_payment_id is not null and a.created_at >= b.month_start and a.created_at < b.month_end),
    (select count(*)::int from public.patients p where p.lead_status in ('NEW_LEAD', 'DROPPED_OFF'));
$$;

-- ---------------------------------------------------------------------------
-- Access: health data, so only the server (secret key) can touch it.
-- RLS is on with no policies. Signing in to Supabase Auth alone grants nothing;
-- the dashboard checks the admin's email on the server, then reads the data.
-- ---------------------------------------------------------------------------

alter table public.patients       enable row level security;
alter table public.cases          enable row level security;
alter table public.appointments   enable row level security;
alter table public.bot_sessions   enable row level security;
alter table public.bot_settings   enable row level security;
alter table public.audit_logs     enable row level security;
alter table public.webhook_events enable row level security;
alter table public.case_counters  enable row level security;

revoke all on
  public.patients, public.cases, public.appointments, public.bot_sessions,
  public.bot_settings, public.audit_logs, public.webhook_events, public.case_counters
from anon, authenticated;

grant select, insert, update, delete on
  public.patients, public.cases, public.appointments, public.bot_sessions,
  public.bot_settings, public.audit_logs, public.webhook_events, public.case_counters
to service_role;
grant usage, select on sequence public.audit_logs_id_seq, public.booking_code_seq to service_role;

revoke execute on function
  public.capture_lead(text, text),
  public.active_case(uuid),
  public.next_case_number(),
  public.lock_schedule(),
  public.expire_stale_holds(),
  public.hold_slot(uuid, uuid, text, timestamptz, timestamptz, text, boolean, int),
  public.confirm_payment(uuid, text),
  public.reschedule_appointment(uuid, timestamptz, timestamptz),
  public.claim_due_reminders(int),
  public.claim_due_nudges(int),
  public.admin_kpis(timestamptz)
from public, anon, authenticated;

grant execute on function
  public.capture_lead(text, text),
  public.active_case(uuid),
  public.next_case_number(),
  public.lock_schedule(),
  public.expire_stale_holds(),
  public.hold_slot(uuid, uuid, text, timestamptz, timestamptz, text, boolean, int),
  public.confirm_payment(uuid, text),
  public.reschedule_appointment(uuid, timestamptz, timestamptz),
  public.claim_due_reminders(int),
  public.claim_due_nudges(int),
  public.admin_kpis(timestamptz)
to service_role;

commit;
