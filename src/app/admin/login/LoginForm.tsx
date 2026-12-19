"use client";

import { AlertTriangle, Loader2, LogIn } from "lucide-react";
import { useActionState } from "react";
import { login, type LoginState } from "../actions";
import { buttonClass, cn, inputClass } from "../_components/ui";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  return (
    <form action={action} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Email</span>
        <input
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          className={inputClass}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
        <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
      </label>
      {state.error && (
        <p className="flex items-start gap-1.5 text-sm text-red-700" role="alert">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={cn(buttonClass("primary"), "w-full py-2.5")}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <LogIn className="size-4" />} Sign in
      </button>
    </form>
  );
}
