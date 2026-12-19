import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

let client: SupabaseClient<Database> | undefined;

/**
 * Browser client for the /admin login page: sign in, sign out, nothing else.
 * It uses the publishable key, and RLS gives that key no access to any table,
 * so patient data is only ever read on the server with db() after getAdmin().
 * Kept apart from supabase.ts, which is server-only and holds the secret key.
 */
export function browserClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see .env.example)");
  }
  client ??= createBrowserClient<Database>(url, key);
  return client;
}
