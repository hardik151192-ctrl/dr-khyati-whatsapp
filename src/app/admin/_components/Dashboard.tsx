"use client";

import { CalendarDays, CheckCircle2, LogOut, Settings, Stethoscope, Users, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DashboardData } from "@/lib/admin/types";
import { logout } from "../actions";
import { AppointmentsTab } from "./AppointmentsTab";
import { KpiBar } from "./KpiBar";
import { LeadsTab } from "./LeadsTab";
import { PatientDrawer } from "./PatientDrawer";
import { SettingsTab } from "./SettingsTab";
import { buttonClass, cn } from "./ui";

export type ShowToast = (message: string, tone?: "success" | "error") => void;
type Tab = "appointments" | "leads" | "settings";

const TABS: { value: Tab; label: string; short: string; icon: typeof Users }[] = [
  { value: "appointments", label: "Appointments", short: "Appointments", icon: CalendarDays },
  { value: "leads", label: "Leads CRM", short: "Leads", icon: Users },
  { value: "settings", label: "Settings & Logs", short: "Settings", icon: Settings },
];

export function Dashboard({ data, adminEmail }: { data: DashboardData; adminEmail: string }) {
  const [tab, setTab] = useState<Tab>("appointments");
  const [patientId, setPatientId] = useState<string | null>(null);
  const [toastState, setToastState] = useState<{ message: string; tone: "success" | "error"; id: number } | null>(null);
  const now = useMemo(() => new Date(data.now), [data.now]);

  const toast = useCallback<ShowToast>((message, tone = "success") => setToastState({ message, tone, id: Date.now() }), []);
  const closeDrawer = useCallback(() => setPatientId(null), []);

  useEffect(() => {
    if (!toastState) return;
    const timer = setTimeout(() => setToastState(null), 4000);
    return () => clearTimeout(timer);
  }, [toastState]);

  return (
    <div className="min-h-screen bg-slate-50/60">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="rounded-lg bg-teal-600 p-1.5 text-white">
              <Stethoscope className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-900">Dr. Khyati Patel</p>
              <p className="truncate text-xs text-slate-500">Clinic dashboard · {adminEmail}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium sm:px-2.5",
                data.settings.bot_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700",
              )}
            >
              <span className={cn("size-2 rounded-full", data.settings.bot_active ? "bg-emerald-500" : "bg-red-500")} />
              <span className="sr-only sm:not-sr-only">{data.settings.bot_active ? "Bot Active" : "Bot Paused"}</span>
              <span className="sm:hidden" aria-hidden>{data.settings.bot_active ? "On" : "Paused"}</span>
            </span>
            <form action={logout}>
              <button type="submit" className={buttonClass("secondary", "sm")}>
                <LogOut className="size-4" aria-hidden /> Logout
              </button>
            </form>
          </div>
        </div>
        <nav aria-label="Sections" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-2 sm:px-4">
          {TABS.map(({ value, label, short, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              aria-current={tab === value ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition",
                tab === value ? "border-teal-600 text-teal-700" : "border-transparent text-slate-500 hover:text-slate-800",
              )}
            >
              <Icon className="size-4" aria-hidden />
              <span className="sm:hidden">{short}</span>
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <KpiBar kpis={data.kpis} />
        {tab === "appointments" && (
          <AppointmentsTab appointments={data.appointments} now={now} onOpenPatient={setPatientId} toast={toast} />
        )}
        {tab === "leads" && <LeadsTab leads={data.leads} now={now} onOpenPatient={setPatientId} />}
        {tab === "settings" && (
          <SettingsTab settings={data.settings} logs={data.logs} onOpenPatient={setPatientId} toast={toast} />
        )}
      </main>

      <PatientDrawer patientId={patientId} onClose={closeDrawer} toast={toast} />

      {toastState && (
        <div
          key={toastState.id}
          role="status"
          className={cn(
            "fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-sm items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg sm:inset-x-auto sm:right-6",
            toastState.tone === "success" ? "bg-slate-900" : "bg-red-600",
          )}
        >
          {toastState.tone === "success" ? <CheckCircle2 className="size-4 text-emerald-400" /> : <XCircle className="size-4" />}
          {toastState.message}
        </div>
      )}
    </div>
  );
}
