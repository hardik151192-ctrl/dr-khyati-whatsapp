"use client";

import { AlertTriangle, IndianRupee, Loader2, Power, Save, ScrollText } from "lucide-react";
import { useState, useTransition } from "react";
import { describeEvent, EVENT_TYPES, isErrorEvent } from "@/lib/admin/events";
import type { LogRow } from "@/lib/admin/types";
import type { BotSettings } from "@/lib/database.types";
import { formatStampIST } from "@/lib/time";
import { FEE_MAX_INR, FEE_MIN_INR } from "@/lib/admin/validate";
import { getAuditLogs, saveFees, saveSettings, toggleBot } from "../actions";
import type { ShowToast } from "./Dashboard";
import { buttonClass, cn, displayName, EmptyState, formatINR, formatPhone, inputClass } from "./ui";

export function SettingsTab({
  settings,
  logs,
  onOpenPatient,
  toast,
}: {
  settings: BotSettings;
  logs: LogRow[];
  onOpenPatient: (id: string) => void;
  toast: ShowToast;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-6">
        <BotToggle active={settings.bot_active} toast={toast} />
        <FeesForm
          key={`${settings.new_case_fee_inr}|${settings.followup_fee_inr}`}
          settings={settings}
          toast={toast}
        />
        <ClinicForm settings={settings} toast={toast} />
      </div>
      <AuditLogs initial={logs} onOpenPatient={onOpenPatient} />
    </div>
  );
}

function Card({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-900">
        <span className="text-teal-600">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function BotToggle({ active, toast }: { active: boolean; toast: ShowToast }) {
  const [pending, start] = useTransition();
  const [shown, setShown] = useState(active);
  // Follow the server value after a refresh, unless a change is in flight.
  const value = pending ? shown : active;

  const flip = () => {
    const next = !value;
    if (!next && !confirm("Pause the bot? Patients will be told online booking is paused. Reminders still go out.")) return;
    setShown(next);
    start(async () => {
      const result = await toggleBot(next);
      toast(result.ok ? (result.message ?? "Saved") : result.error, result.ok ? "success" : "error");
    });
  };

  return (
    <Card title="WhatsApp bot" icon={<Power className="size-4" />}>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className={cn("flex items-center gap-2 text-base font-semibold", value ? "text-emerald-700" : "text-red-700")}>
            <span className={cn("size-2.5 rounded-full", value ? "animate-pulse bg-emerald-500" : "bg-red-500")} />
            {value ? "Bot Active" : "Bot Paused"}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {value ? "Patients can book on WhatsApp." : "Patients are asked to call the clinic. No nudges are sent."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={value}
          aria-label="Bot active"
          onClick={flip}
          disabled={pending}
          className={cn(
            "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:opacity-60",
            value ? "bg-emerald-500" : "bg-red-400",
          )}
        >
          <span className={cn("inline-block size-5 rounded-full bg-white shadow transition", value ? "translate-x-6" : "translate-x-1")} />
        </button>
      </div>
    </Card>
  );
}

function FeesForm({ settings, toast }: { settings: BotSettings; toast: ShowToast }) {
  const saved = { new_case_fee_inr: String(settings.new_case_fee_inr), followup_fee_inr: String(settings.followup_fee_inr) };
  const [values, setValues] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const dirty = values.new_case_fee_inr !== saved.new_case_fee_inr || values.followup_fee_inr !== saved.followup_fee_inr;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const summary = `New Case ₹${values.new_case_fee_inr}, Follow-Up ₹${values.followup_fee_inr}`;
    if (!confirm(`Change booking fees to ${summary}?\n\nNew bookings are charged the new amount. Payment links already sent keep their amount.`)) return;
    start(async () => {
      const result = await saveFees(values);
      setError(result.ok ? null : result.error);
      if (result.ok) toast(result.message ?? "Saved", "success");
    });
  };

  const fee = (key: keyof typeof values, label: string, hint: string, current: number) => (
    <label className="block rounded-lg border border-slate-200 p-3">
      <span className="block text-sm font-medium text-slate-700">{label}</span>
      <span className="block text-xs text-slate-500">
        {hint} · now {formatINR(current)}
      </span>
      <span className="relative mt-2 block">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500">₹</span>
        <input
          type="number"
          inputMode="numeric"
          min={FEE_MIN_INR}
          max={FEE_MAX_INR}
          step={1}
          required
          value={values[key]}
          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
          className={cn(inputClass, "pl-7 text-base font-semibold")}
        />
      </span>
    </label>
  );

  return (
    <Card title="Booking fees" icon={<IndianRupee className="size-4" />}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {fee("new_case_fee_inr", "New Case Fee", "First visit, or case over 1 year old", settings.new_case_fee_inr)}
          {fee("followup_fee_inr", "Follow-Up Fee", "Within 1 year of the case", settings.followup_fee_inr)}
        </div>
        <p className="text-xs text-slate-500">
          The bot quotes and charges these amounts in INR. A change applies to bookings priced from now on;
          payment links already sent keep their amount.
        </p>
        {error && (
          <p className="flex items-start gap-1.5 text-sm text-red-700" role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        )}
        <button type="submit" disabled={saving || !dirty} className={buttonClass("primary")}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save Fees
        </button>
      </form>
    </Card>
  );
}

function ClinicForm({ settings, toast }: { settings: BotSettings; toast: ShowToast }) {
  const [values, setValues] = useState({
    slot_duration_mins: String(settings.slot_duration_mins),
    clinic_contact_number: settings.clinic_contact_number ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const result = await saveSettings(values);
      setError(result.ok ? null : result.error);
      if (result.ok) toast(result.message ?? "Saved", "success");
    });
  };

  const field = (key: keyof typeof values, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input value={values[key]} onChange={set(key)} required className={inputClass} {...props} />
    </label>
  );

  return (
    <Card title="Clinic settings" icon={<Save className="size-4" />}>
      <form onSubmit={submit} className="space-y-4">
        {field("slot_duration_mins", "Slot duration (minutes)", { type: "number", min: 5, max: 120, step: 5, inputMode: "numeric" })}
        {field("clinic_contact_number", "Clinic Contact Number", { type: "tel", placeholder: "+91 98765 43210" })}
        <p className="text-xs text-slate-500">
          A new slot length applies to bookings made from now on. Existing appointments keep theirs.
        </p>
        {error && (
          <p className="flex items-start gap-1.5 text-sm text-red-700" role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        )}
        <button type="submit" disabled={saving} className={buttonClass("primary")}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save Settings
        </button>
      </form>
    </Card>
  );
}

function AuditLogs({ initial, onOpenPatient }: { initial: LogRow[]; onOpenPatient: (id: string) => void }) {
  const [type, setType] = useState("");
  const [filtered, setFiltered] = useState<LogRow[] | null>(null);
  const [loading, start] = useTransition();
  // Unfiltered: always the latest rows from the server (they refresh after every change).
  const rows = type ? (filtered ?? []) : initial;

  const choose = (next: string) => {
    setType(next);
    setFiltered(null);
    if (next) start(async () => setFiltered(await getAuditLogs(next)));
  };

  return (
    <Card title="System audit logs" icon={<ScrollText className="size-4" />}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="block w-full sm:w-72">
          <span className="sr-only">Event type</span>
          <select value={type} onChange={(e) => choose(e.target.value)} className={inputClass}>
            <option value="">All events (latest 50)</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        {loading && <Loader2 className="size-4 animate-spin text-slate-400" />}
      </div>

      {rows.length === 0 && !loading ? (
        <EmptyState icon={<ScrollText className="size-8" />} title="No log entries" />
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="whitespace-nowrap px-5 py-2">Time (IST)</th>
                <th scope="col" className="px-3 py-2">Event</th>
                <th scope="col" className="px-5 py-2">Patient</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((log) => {
                const error = isErrorEvent(log.event_type);
                const view = describeEvent(log.event_type, log.payload);
                return (
                  <tr key={log.id} className={cn(error && "bg-red-50")}>
                    <td className={cn("whitespace-nowrap px-5 py-2 align-top", error ? "text-red-700" : "text-slate-500")}>
                      {formatStampIST(new Date(log.created_at))}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className={cn("font-mono text-xs", error ? "font-semibold text-red-700" : "text-slate-500")}>
                        {error && <AlertTriangle className="mr-1 inline size-3" aria-label="Error" />}
                        {log.event_type}
                      </p>
                      <p className={cn(error ? "text-red-800" : "text-slate-800")}>
                        {view.title}
                        {view.detail && <span className={cn("block break-words text-xs", error ? "text-red-700" : "text-slate-500")}>{view.detail}</span>}
                      </p>
                    </td>
                    <td className="px-5 py-2 align-top">
                      {log.patient_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenPatient(log.patient_id!)}
                          className="text-left text-teal-800 hover:underline"
                        >
                          {displayName(log.patient?.full_name)}
                          {log.patient && <span className="block text-xs text-slate-500">{formatPhone(log.patient.phone)}</span>}
                        </button>
                      ) : (
                        <span className="text-slate-400">System</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
