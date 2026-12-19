import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { loadDashboard } from "@/lib/admin/data";
import { getAdmin } from "@/lib/supabase-auth";
import { Dashboard } from "./_components/Dashboard";

export const metadata: Metadata = { title: "Clinic dashboard · Dr. Khyati Patel" };

/**
 * The skeleton is the static shell; everything that needs the login cookie or
 * patient data streams in behind the boundary (required by cacheComponents).
 * Patient data is never cached.
 */
export default function AdminPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <AdminDashboard />
    </Suspense>
  );
}

async function AdminDashboard() {
  // The proxy already sent signed-out visitors to the login page; check again here.
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  const data = await loadDashboard();
  return <Dashboard data={data} adminEmail={admin.email ?? ""} />;
}

function DashboardSkeleton() {
  return (
    <div className="min-h-screen bg-slate-50/60" aria-busy="true" aria-label="Loading dashboard">
      <div className="h-[105px] border-b border-slate-200 bg-white" />
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[108px] animate-pulse rounded-xl bg-white ring-1 ring-slate-200" />
          ))}
        </div>
        <div className="grid gap-3 xl:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-xl bg-white ring-1 ring-slate-200" />
          ))}
        </div>
      </div>
    </div>
  );
}
