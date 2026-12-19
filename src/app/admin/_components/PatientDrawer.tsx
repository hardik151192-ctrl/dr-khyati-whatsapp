"use client";

import { CalendarClock, Loader2, Lock, NotebookPen, X } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { describeEvent, type Tone as EventTone } from "@/lib/admin/events";
import type { PatientDetails } from "@/lib/admin/types";
import type { LeadStatus } from "@/lib/database.types";
import { formatSlotIST, formatStampIST, TIME_ZONE } from "@/lib/time";
import { getPatientDetails, saveNotes } from "../actions";
import type { ShowToast } from "./Dashboard";
import { Badge, buttonClass, cn, displayName, formatINR, formatPhone, inputClass, StatusBadge, WhatsAppButton } from "./ui";

/** Right-side slide-over. Renders nothing while no patient is selected. */
export function PatientDrawer({ patientId, onClose, toast }: { patientId: string | null; onClose: () => void; toast: ShowToast }) {
  useEffect(() => {
    if (!patientId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [patientId, onClose]);

  if (!patientId) return null;
  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <div className="absolute inset-0 bg-slate-900/30 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-lg flex-col bg-white shadow-2xl">
        {/* key: a different patient starts with fresh state */}
        <PatientPanel key={patientId} patientId={patientId} onClose={onClose} toast={toast} />
      </aside>
    </div>
  );
}

function PatientPanel({ patientId, onClose, toast }: { patientId: string; onClose: () => void; toast: ShowToast }) {
  const [details, setDetails] = useState<PatientDetails | null | undefined>(undefined);
  const [loading, startLoading] = useTransition();

  const load = useCallback(() => {
    startLoading(async () => {
      try {
        setDetails(await getPatientDetails(patientId));
      } catch {
        setDetails(null);
      }
    });
  }, [patientId]);

  useEffect(load, [load]);

  const p = details?.patient;
  return (
    <>
      <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          <h2 id="drawer-title" className="truncate text-lg font-semibold text-slate-900">
            {p ? displayName(p.full_name) : "Patient"}
          </h2>
          {p && <p className="text-sm text-slate-500">{formatPhone(p.phone)}</p>}
        </div>
        <button type="button" onClick={onClose} className={buttonClass("ghost", "sm")} aria-label="Close">
          <X className="size-5" />
        </button>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {details === undefined && (
          <div className="flex justify-center py-16 text-slate-400">
            <Loader2 className="size-6 animate-spin" aria-label="Loading" />
          </div>
        )}
        {details === null && <p className="text-sm text-red-600">Could not load this patient.</p>}
        {details && <PatientDetailsView details={details} refreshing={loading} onSaved={load} toast={toast} />}
      </div>
    </>
  );
}

/** The drawer's content for loaded details (exported for previews). */
export function PatientDetailsView({
  details,
  refreshing,
  onSaved,
  toast,
}: {
  details: PatientDetails;
  refreshing: boolean;
  onSaved: () => void;
  toast: ShowToast;
}) {
  const p = details.patient;
  return (
          <>
            <section className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm ring-1 ring-inset ring-slate-200">
              <Field label="Age">{p.age ?? "–"}</Field>
              <Field label="Gender">{p.gender === "M" ? "Male" : p.gender === "F" ? "Female" : "–"}</Field>
              <Field label="Active case">
                {details.activeCase ? <span className="font-mono">{details.activeCase.case_number}</span> : "None"}
              </Field>
              <Field label="Case expires">
                {details.activeCase ? fullDate(details.activeCase.expires_at) : "–"}
              </Field>
              <Field label="Lead status">{LEAD_STATUS[p.lead_status]}</Field>
              <Field label="Nudges">{p.nudge_count}/2</Field>
              <div className="col-span-2">
                <WhatsAppButton phone={p.phone} />
              </div>
            </section>

            <NotesForm
              key={`${p.doctor_notes}|${p.follow_up_date}`}
              patientId={p.id}
              initialNotes={p.doctor_notes ?? ""}
              initialDate={p.follow_up_date ?? ""}
              onSaved={onSaved}
              toast={toast}
            />

            {details.appointments.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Bookings</h3>
                <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                  {details.appointments.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span>
                        <span className="font-mono text-xs text-slate-500">{a.booking_code}</span>{" "}
                        {formatSlotIST(new Date(a.slot_start))}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-500">{formatINR(a.amount_inr)}</span>
                        <StatusBadge status={a.status} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
                Activity timeline {refreshing && <Loader2 className="size-3.5 animate-spin text-slate-400" />}
              </h3>
              {details.timeline.length === 0 ? (
                <p className="text-sm text-slate-500">No activity yet.</p>
              ) : (
                <ol className="relative space-y-4 border-l border-slate-200 pl-5">
                  {details.timeline.map((log) => {
                    const view = describeEvent(log.event_type, log.payload);
                    return (
                      <li key={log.id} className="relative">
                        <span className={cn("absolute -left-[26px] top-1.5 size-2.5 rounded-full ring-4 ring-white", DOT[view.tone])} />
                        <p className={cn("text-sm font-medium", view.tone === "error" ? "text-red-700" : "text-slate-900")}>
                          {view.title}
                        </p>
                        {view.detail && <p className="text-sm text-slate-600">{view.detail}</p>}
                        <time className="text-xs text-slate-400" dateTime={log.created_at}>
                          {formatStampIST(new Date(log.created_at))} IST
                        </time>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </>
  );
}

const LEAD_STATUS: Record<LeadStatus, string> = {
  NEW_LEAD: "New lead",
  DROPPED_OFF: "Dropped off",
  BOOKED: "Booked",
  RETURNING: "Returning",
};

const fullDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: TIME_ZONE, day: "numeric", month: "short", year: "numeric" });

const DOT: Record<EventTone, string> = {
  default: "bg-teal-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  error: "bg-red-500",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 text-slate-900">{children}</p>
    </div>
  );
}

function NotesForm({
  patientId,
  initialNotes,
  initialDate,
  onSaved,
  toast,
}: {
  patientId: string;
  initialNotes: string;
  initialDate: string;
  onSaved: () => void;
  toast: ShowToast;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [date, setDate] = useState(initialDate);
  const [saving, startSaving] = useTransition();
  const dirty = notes !== initialNotes || date !== initialDate;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    startSaving(async () => {
      const result = await saveNotes(patientId, notes, date);
      toast(result.ok ? (result.message ?? "Saved") : result.error, result.ok ? "success" : "error");
      if (result.ok) onSaved();
    });
  };

  return (
    <form onSubmit={save} className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <NotebookPen className="size-4 text-teal-600" aria-hidden /> Doctor notes
        </h3>
        <Badge tone="slate">
          <Lock className="size-3" aria-hidden /> Private
        </Badge>
      </div>
      <label className="block">
        <span className="sr-only">Private notes</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          maxLength={5000}
          placeholder="Only you can see these notes. They are never sent to the patient."
          className={inputClass}
        />
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <CalendarClock className="size-3.5" aria-hidden /> Follow-up date
          </span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(inputClass, "w-auto")} />
        </label>
        {date && (
          <button type="button" onClick={() => setDate("")} className={buttonClass("ghost", "sm")}>
            Clear date
          </button>
        )}
        <button type="submit" disabled={!dirty || saving} className={cn(buttonClass("primary"), "ml-auto")}>
          {saving && <Loader2 className="size-4 animate-spin" />} Save
        </button>
      </div>
    </form>
  );
}
