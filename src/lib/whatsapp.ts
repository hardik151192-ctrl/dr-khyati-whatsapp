import "server-only";
import { env } from "./env";
import { isValidHmac } from "./signature";

// --- Incoming ---------------------------------------------------------------

export type IncomingMessage = {
  id: string;
  from: string; // 919876543210
  type: string; // "text" | "interactive" | "button" | "image" | "document" | others (audio, sticker ...)
  profileName: string | null;
  text: string | null; // typed text, or the label of the tapped button / list row
  replyId: string | null; // id of the tapped button / list row
  hasMedia: boolean; // image or document; the file itself is never downloaded
};

/** Answers Meta's GET verification. Returns the challenge to echo, or null to reject. */
export function verifyWebhookChallenge(params: URLSearchParams): string | null {
  const ok =
    params.get("hub.mode") === "subscribe" &&
    params.get("hub.verify_token") === env("WHATSAPP_VERIFY_TOKEN");
  return ok ? params.get("hub.challenge") : null;
}

/** Checks X-Hub-Signature-256 against the raw request body. */
export function verifyWhatsAppSignature(rawBody: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  return isValidHmac(rawBody, header.slice("sha256=".length), env("WHATSAPP_APP_SECRET"));
}

type RawMessage = {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  image?: { caption?: string };
  document?: { caption?: string };
  button?: { text: string; payload?: string };
  interactive?: {
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string };
  };
};

type RawWebhook = {
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: RawMessage[];
      };
    }[];
  }[];
};

/**
 * Extracts patient messages from a webhook body. Delivery receipts and the
 * doctor's own messages sent from her phone (coexistence echoes) are skipped.
 */
export function parseIncomingMessages(body: unknown): IncomingMessage[] {
  const messages: IncomingMessage[] = [];
  for (const entry of (body as RawWebhook | null)?.entry ?? []) {
    for (const { field, value } of entry.changes ?? []) {
      if (field !== "messages") continue;
      if (value?.metadata?.phone_number_id !== env("WHATSAPP_PHONE_NUMBER_ID")) continue;
      for (const m of value.messages ?? []) {
        // Reactions and system notices are not something to reply to.
        if (m.type === "reaction" || m.type === "system") continue;
        const tapped = m.interactive?.button_reply ?? m.interactive?.list_reply;
        messages.push({
          id: m.id,
          from: m.from,
          type: m.type,
          profileName: value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null,
          text:
            m.text?.body ??
            tapped?.title ??
            m.button?.text ??
            m.image?.caption ??
            m.document?.caption ??
            null,
          replyId: tapped?.id ?? m.button?.payload ?? null,
          hasMedia: m.type === "image" || m.type === "document",
        });
      }
    }
  }
  return messages;
}

// --- Outgoing ---------------------------------------------------------------

export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Meta's error code; 131047 means the 24-hour window closed and a template is needed. */
    readonly code?: number,
  ) {
    super(message);
    this.name = "WhatsAppError";
  }
}

async function send(to: string, message: Record<string, unknown>): Promise<string> {
  const version = process.env.WHATSAPP_GRAPH_VERSION?.trim() || "v26.0";
  const response = await fetch(
    `https://graph.facebook.com/${version}/${env("WHATSAPP_PHONE_NUMBER_ID")}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env("WHATSAPP_ACCESS_TOKEN")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        ...message,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  const result = (await response.json().catch(() => null)) as {
    messages?: { id: string }[];
    error?: { message?: string; code?: number };
  } | null;
  const id = result?.messages?.[0]?.id;
  if (!response.ok || !id) {
    throw new WhatsAppError(
      `WhatsApp send failed (${response.status}): ${result?.error?.message ?? "unexpected response"}`,
      response.status,
      result?.error?.code,
    );
  }
  return id;
}

/** Meta rejects over-long labels, so catch them here with a clear message. */
function checkLength(label: string, value: string, max: number) {
  if (!value || value.length > max) {
    throw new Error(`WhatsApp ${label} must be 1-${max} characters: "${value}"`);
  }
}

// Text, buttons and lists only reach patients who messaged in the last 24 hours.
// Outside that window use sendTemplate. All return the WhatsApp message id.

export function sendText(to: string, text: string): Promise<string> {
  checkLength("text", text, 4096);
  return send(to, { type: "text", text: { body: text, preview_url: false } });
}

export type ReplyButton = { id: string; title: string };

export function sendButtons(to: string, text: string, buttons: ReplyButton[]): Promise<string> {
  checkLength("button message text", text, 1024);
  if (buttons.length < 1 || buttons.length > 3) throw new Error("WhatsApp allows 1-3 buttons");
  for (const b of buttons) checkLength("button title", b.title, 20);
  return send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text },
      action: { buttons: buttons.map((reply) => ({ type: "reply", reply })) },
    },
  });
}

export type ListRow = { id: string; title: string; description?: string };
export type ListSection = { title: string; rows: ListRow[] };

/** WhatsApp caps a list at 10 rows in total, across all sections. */
export function sendList(
  to: string,
  text: string,
  buttonLabel: string,
  sections: ListSection[],
): Promise<string> {
  checkLength("list text", text, 4096);
  checkLength("list button", buttonLabel, 20);
  const rows = sections.flatMap((s) => s.rows);
  if (rows.length < 1 || rows.length > 10) throw new Error("WhatsApp allows 1-10 list rows");
  for (const s of sections) checkLength("section title", s.title, 24);
  for (const r of rows) {
    checkLength("row title", r.title, 24);
    if (r.description) checkLength("row description", r.description, 72);
  }
  return send(to, {
    type: "interactive",
    interactive: { type: "list", body: { text }, action: { button: buttonLabel, sections } },
  });
}

/**
 * Sends a template approved in WhatsApp Manager.
 * @param bodyParams values for {{1}}, {{2}} ... in order
 * @param quickReplyPayloads one payload per quick-reply button on the template
 */
export function sendTemplate(
  to: string,
  name: string,
  language: string,
  bodyParams: string[] = [],
  quickReplyPayloads: string[] = [],
): Promise<string> {
  const components: Record<string, unknown>[] = [];
  if (bodyParams.length) {
    components.push({
      type: "body",
      // Meta rejects newlines, tabs and runs of spaces inside parameters.
      parameters: bodyParams.map((p) => ({ type: "text", text: p.replace(/\s+/g, " ").trim() })),
    });
  }
  quickReplyPayloads.forEach((payload, index) =>
    components.push({
      type: "button",
      sub_type: "quick_reply",
      index: String(index),
      parameters: [{ type: "payload", payload }],
    }),
  );
  return send(to, {
    type: "template",
    template: { name, language: { code: language }, components },
  });
}
