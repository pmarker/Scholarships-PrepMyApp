import { ReplitConnectors } from "@replit/connectors-sdk";

export interface ScholarshipsEmail {
  to: string;
  subject: string;
  text: string;
}

export interface ResendEmailPayload extends ScholarshipsEmail {
  from: string;
  reply_to: string;
}

export interface EmailEnvironment {
  RESEND_FROM_EMAIL?: string;
  RESEND_REPLY_TO_EMAIL?: string;
}

export interface ResendTransportOptions {
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface ResendResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type ResendTransport = (
  path: string,
  options: ResendTransportOptions,
) => Promise<ResendResponse>;

/** Resend answered with an error status. */
export class ResendHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Resend could not send the Scholarships email (HTTP ${status}).`);
    this.name = "ResendHttpError";
  }
}

export function createScholarshipsEmailPayload(
  email: ScholarshipsEmail,
  env: EmailEnvironment = process.env,
): ResendEmailPayload {
  const from = env.RESEND_FROM_EMAIL?.trim();
  const replyTo = env.RESEND_REPLY_TO_EMAIL?.trim();
  if (!from || !replyTo) {
    throw new Error("Scholarships email sender settings are not configured.");
  }

  return {
    from,
    to: email.to,
    subject: email.subject,
    text: email.text,
    reply_to: replyTo,
  };
}

export async function sendScholarshipsEmail(
  email: ScholarshipsEmail,
  transport: ResendTransport = (path, options) =>
    new ReplitConnectors().proxy("resend", path, options),
  idempotencyKey?: string,
): Promise<{ id: string }> {
  const payload = createScholarshipsEmailPayload(email);
  const response = await transport("/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new ResendHttpError(response.status);
  }

  const result = await response.json() as { id?: unknown };
  if (typeof result.id !== "string" || !result.id) {
    throw new Error("Resend did not return an email ID.");
  }
  return { id: result.id };
}
