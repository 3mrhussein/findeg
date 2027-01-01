import { outbox } from '@findeg/platform';
import { createPartnerMembershipServices, type IInvitationService } from '@findeg/partners';
import { OutboxService } from './OutboxService';
import {
  GUEST_ACCESS_KIND,
  ORDER_ACCEPTED_KIND,
  ORDER_CONFIRMED_KIND,
  ORDER_STATUS_KIND,
  PARTNER_INVITATION_KIND,
  type OutboxHandlers,
} from '../domain/types';
import {
  createDefaultEmailProvider,
  type EmailProvider,
  type StructuredLogWriter,
} from '../infrastructure/EmailProvider';
import { createGuestAccessHandler } from '../infrastructure/guest-access-handler';
import { createPartnerInvitationHandler } from '../infrastructure/partner-invitation-handler';
import { createOrderStatusHandler } from '../infrastructure/order-status-handler';
import { createOrderAcceptedHandler } from '../infrastructure/order-accepted-handler';
import { createOrderConfirmedHandler } from '../infrastructure/order-confirmed-handler';

export interface OutboxOptions {
  /** Defaults to logging adapter in staging/`MAIL_ADAPTER=log`, Resend otherwise. */
  emailProvider?: EmailProvider;
  /** Structured log writer for `order.confirmed` and the logging mail adapter. */
  writeLog?: StructuredLogWriter;
  /** Partner Invitation source; defaults to the shared database. Tests inject their own. */
  invitations?: IInvitationService;
  /** Extra or overriding handlers, keyed by row kind. */
  handlers?: OutboxHandlers;
}

export function createOutboxHandlers(options: OutboxOptions = {}): OutboxHandlers {
  const emailProvider = options.emailProvider ?? createDefaultEmailProvider(options.writeLog);
  return {
    [ORDER_ACCEPTED_KIND]: createOrderAcceptedHandler(emailProvider),
    [ORDER_CONFIRMED_KIND]: createOrderConfirmedHandler(options.writeLog),
    [ORDER_STATUS_KIND]: createOrderStatusHandler(emailProvider),
    [GUEST_ACCESS_KIND]: createGuestAccessHandler(emailProvider),
    [PARTNER_INVITATION_KIND]: createPartnerInvitationHandler(
      emailProvider,
      () => options.invitations ?? createPartnerMembershipServices().invitations,
    ),
    ...options.handlers,
  };
}

export function createOutbox(options: OutboxOptions = {}): OutboxService {
  return new OutboxService(createOutboxHandlers(options));
}

/**
 * Drains due rows with the default provider.
 * Retained temporarily until sibling #701 deletes `api/v1/checkout/order/route.ts`.
 */
export function drainOutbox(options?: { limit?: number }) {
  return createOutbox().drain(options);
}

/** Drain, purge and report; retained until worker-only callers fully replace legacy tests. */
export function sweepOutbox(options?: { limit?: number }) {
  return createOutbox().sweep(options);
}

/** Exhausted rows (delivery gave up), newest first, for the Dashboard. */
export function listExhaustedOutbox(limit?: number) {
  return outbox.listExhausted(limit);
}

/** Staff retry: re-queues one exhausted row. False when it is no longer exhausted. */
export function retryOutbox(id: string) {
  return outbox.requeueExhausted(id);
}

export async function countExhaustedOutbox() {
  return (await outbox.countByStatus()).exhausted;
}
