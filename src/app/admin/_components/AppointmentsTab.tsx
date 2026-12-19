"use client";

import { BellRing, CalendarX2, CheckCircle2, FileText, Loader2, Repeat, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { filterAppointments, type AppointmentRange } from "@/lib/admin/filters";
import type { AppointmentRow } from "@/lib/admin/types";
import type { AppointmentStatus } from "@/lib/database.types";
import { formatSlotIST } from "@/lib/time";
import { markCompleted } from "../actions";
import type { ShowToast } from "./Dashboard";
import {
  Badge,
  buttonClass,
  cn,
  displayName,
  EmptyState,
  formatINR,
  formatPhone,
  genderLabel,
  inputClass,
  SegmentedControl,
  StatusBadge,
  VisitBadge,
  WhatsAppButton,
} from "./ui";

const STATUSES: AppointmentStatus[] = ["CONFIRMED", "RESCHEDULED", "PENDING_PAYMENT", "COMPLETED", "EXPIRED"];
const STATUS_LABEL: Record<AppointmentStatus, string> = {
  CONFIRMED: "Confirmed",
  RESCHEDULED: "Rescheduled",
  PENDING_PAYMENT: "Pending payment",
  COMPLETED: "Completed",
  EXPIRED: "Expired",
};

export function AppointmentsTab({
  appointments,
  now,
  onOpenPatient,
  toast,
}: {
  appointments: AppointmentRow[];
  now: Date;
  onOpenPatient: (patientId: string) => void;
  toast: ShowToast;
}) {
  const [range, setRange] = useState<AppointmentRange>("today");
  const [status, setStatus] = useState<AppointmentStatus | "">("");
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => filterAppointments(appointments, { range, status, query }, now),
    [appointments, range, status, query, now],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SegmentedControl
          label="Date range"
          value={range}
          onChange={setRange}
          options={[
            { value: "today", label: "Today" },
            { value: "upcoming", label: "Upcoming" },
            { value: "all", label: "All" },
          ]}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative block sm:w-64">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, phone or DKP-1001"
              className={cn(inputClass, "pl-9")}
            />
          </label>
          <label className="block sm:w-48">
            <span className="sr-only">Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as AppointmentStatus | "")} className={inputClass}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <p className="text-sm text-slate-500">
        {rows.length} appointment{rows.length === 1 ? "" : "s"}
        {range === "all" && " · last 30 days and upcoming"}
      </p>

      {rows.length === 0 ? (
        <EmptyState
          icon={<CalendarX2 className="size-8" />}
          title={range === "today" ? "No appointments today" : "No appointments match"}
          hint={query || status ? "Try clearing the search or status filter." : undefined}
        />
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {rows.map((a) => (
            <AppointmentCard key={a.id} appt={a} onOpenPatient={onOpenPatient} toast={toast} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AppointmentCard({
  appt: a,
  onOpenPatient,
  toast,
}: {
  appt: AppointmentRow;
  onOpenPatient: (id: string) => void;
  toast: ShowToast;
}) {
  const router = useRouter();
  const [completing, startComplete] = useTransition();
  const [reminding, setReminding] = useState(false);
  const live = a.status === "CONFIRMED" || a.status === "RESCHEDULED";

  const complete = () => {
    if (!confirm(`Mark ${a.booking_code} (${displayName(a.patient.full_name)}) as completed?`)) return;
    startComplete(async () => {
      const result = await markCompleted(a.id);
      toast(result.ok ? (result.message ?? "Done") : result.error, result.ok ? "success" : "error");
    });
  };

  const retryReminder = async () => {
    setReminding(true);
    try {
      const response = await fetch("/api/admin/retry-reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointment_id: a.id }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.status === 401) return router.push("/admin/login");
      toast(response.ok ? "Reminder sent on WhatsApp." : (body.error ?? "Reminder failed."), response.ok ? "success" : "error");
      router.refresh();
    } finally {
      setReminding(false);
    }
  };

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold text-slate-900">{formatSlotIST(new Date(a.slot_start))}</p>
          <p className="mt-0.5 font-mono text-xs text-slate-500">{a.booking_code}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <VisitBadge type={a.visit_type} caseNumber={a.case_number} />
          <StatusBadge status={a.status} paid={a.paid} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenPatient(a.patient.id)}
        className="mt-3 block w-full rounded-lg text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-600"
      >
        <span className="font-medium text-teal-800 underline-offset-2 hover:underline">{displayName(a.patient.full_name)}</span>
        <span className="text-sm text-slate-500">
          {" "}
          · {a.patient.age ?? "–"} / {genderLabel(a.patient.gender)} · {formatPhone(a.patient.phone)}
        </span>
        {a.symptoms && <span className="mt-1 line-clamp-2 block text-sm text-slate-600">{a.symptoms}</span>}
      </button>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {a.has_report && (
          <Badge tone="blue">
            <FileText className="size-3" aria-hidden /> Report in WhatsApp
          </Badge>
        )}
        <Badge tone={a.reschedule_count >= 2 ? "amber" : "slate"}>
          <Repeat className="size-3" aria-hidden /> {a.reschedule_count}/2
        </Badge>
        <Badge tone="slate">
          {formatINR(a.amount_inr)}
          {a.paid ? " paid" : ""}
        </Badge>
        {live && a.reminder_5m_sent && <Badge tone="green">Reminder sent</Badge>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        <WhatsAppButton phone={a.patient.phone} />
        {live && (
          <>
            <button type="button" onClick={complete} disabled={completing} className={buttonClass("secondary")}>
              {completing ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4 text-teal-600" />}
              Mark Completed
            </button>
            <button type="button" onClick={retryReminder} disabled={reminding} className={buttonClass("secondary")}>
              {reminding ? <Loader2 className="size-4 animate-spin" /> : <BellRing className="size-4 text-amber-500" />}
              Retry Reminder
            </button>
          </>
        )}
      </div>
    </li>
  );
}
