import type { ReactElement } from 'react';
import { Resend } from 'resend';
import env from '@findeg/env';

export interface OutgoingEmailMeta {
  /** Durable outbox row id (e.g. `order.accepted:42`). */
  eventId: string;
  /** Outbox event kind (e.g. `order.accepted`, `order-status`, `guest-access`). */
  kind: string;
  /** Associated order id when the event belongs to an order. */
  orderId?: number;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  react: ReactElement;
  /** Provider-side dedup key so at-least-once delivery does not send twice. */
  idempotencyKey: string;
  /** Non-PII metadata consumed by the logging mail adapter. */
  meta?: OutgoingEmailMeta;
}

/** Sends one email, throwing on any failure so the outbox retries it. */
export interface EmailProvider {
  send(email: OutgoingEmail): Promise<void>;
}

export type StructuredLogWriter = (line: string) => void;

export interface LoggingEmailLogEntry {
  eventId: string;
  kind: string;
  orderId?: number;
}

function defaultWriteLog(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * True when staging mode or explicit log adapter mode is enabled.
 * Reads `process.env.APP_ENV` directly because `APP_ENV` schema validation lands in #702.
 */
export function shouldUseLoggingMailAdapter(
  mailAdapter: string | undefined = process.env.MAIL_ADAPTER,
  appEnv: string | undefined = process.env.APP_ENV,
): boolean {
  return appEnv === 'staging' || mailAdapter === 'log';
}

/**
 * Zero-PII mail adapter for staging and local log-only runs.
 * Outputs strictly `{ eventId, kind, orderId }` (omitting `orderId` when absent) and never
 * logs recipient email, name, phone, guest code, or tracking/invitation links.
 */
export class LoggingEmailProvider implements EmailProvider {
  constructor(private readonly writeLog: StructuredLogWriter = defaultWriteLog) {}

  send({ idempotencyKey, meta }: OutgoingEmail): Promise<void> {
    const entry: LoggingEmailLogEntry = {
      eventId: meta?.eventId ?? idempotencyKey,
      kind: meta?.kind ?? 'email',
      ...(meta?.orderId !== undefined ? { orderId: meta.orderId } : {}),
    };
    this.writeLog(JSON.stringify(entry));
    return Promise.resolve();
  }
}

export class ResendEmailProvider implements EmailProvider {
  async send({ to, subject, react, idempotencyKey }: OutgoingEmail): Promise<void> {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured');
    const resend = new Resend(env.RESEND_API_KEY);
    const { error } = await resend.emails.send(
      { from: `${env.EMAIL_FROM_NAME} <${env.EMAIL_FROM}>`, to, subject, react },
      { idempotencyKey },
    );
    if (error) throw new Error(`Resend rejected the email: ${error.name}: ${error.message}`);
  }
}

export function createDefaultEmailProvider(writeLog?: StructuredLogWriter): EmailProvider {
  const mailAdapter = process.env.MAIL_ADAPTER ?? env.MAIL_ADAPTER;
  if (shouldUseLoggingMailAdapter(mailAdapter, process.env.APP_ENV)) {
    return new LoggingEmailProvider(writeLog);
  }
  return new ResendEmailProvider();
}
