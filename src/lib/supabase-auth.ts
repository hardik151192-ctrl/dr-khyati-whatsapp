import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { env } from "./env";

/**
 * Server-side Supabase Auth client that reads the login session from cookies.
 * In a Server Component cookies are read-only, so refreshed tokens are written
 * only from Server Functions and Route Handlers; the write is skipped elsewhere.
 */
export async function authClient() {
  const store = await cookies();
  // Supabase reads the clock (Date.now) to check the session's expiry. Mark
  // everything after this point as request-time work so Next.js never tries to
  // prerender it (cacheComponents would otherwise flag the clock read).
  await io();
  return createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component: nothing to do.
        }
      },
    },
  });
}

/**
 * The signed-in doctor, or null. Only ADMIN_EMAIL counts: any other account
 * that exists in Supabase Auth is refused. Call before every use of db() in /admin.
 * getUser() asks Supabase to verify the session rather than trusting the cookie.
 */
export async function getAdmin(): Promise<User | null> {
  const { data, error } = await (await authClient()).auth.getUser();
  if (error || !data.user?.email) return null;
  return data.user.email.toLowerCase() === env("ADMIN_EMAIL").toLowerCase() ? data.user : null;
}
