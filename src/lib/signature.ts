import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/** Checks an HMAC-SHA256 hex signature in constant time. `rawBody` must be the unparsed body. */
export function isValidHmac(rawBody: string, signatureHex: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const received = Buffer.from(signatureHex, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
