import "server-only";

/** Reads a required environment variable, failing with a message that names it. */
export function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}
