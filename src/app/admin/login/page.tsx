import { Stethoscope } from "lucide-react";
import type { Metadata } from "next";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Dr. Khyati Patel" };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-teal-50 to-white px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <span className="inline-flex rounded-2xl bg-teal-600 p-3 text-white shadow-sm">
            <Stethoscope className="size-7" aria-hidden />
          </span>
          <h1 className="mt-4 text-xl font-semibold text-slate-900">Dr. Khyati Patel</h1>
          <p className="mt-1 text-sm text-slate-500">Clinic dashboard sign in</p>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
