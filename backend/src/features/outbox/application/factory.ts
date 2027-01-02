import { outbox } from '@findeg/platform';
import { createPartnerMembershipServices, type IInvitationService } from '@findeg/partners';
import { OutboxService } from './OutboxService';
import {
  CATALOG_CHANGED_KIND,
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
import { createCatalogChangedHandler } from '../infrastructure/catalog-changed-handler';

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
    [CATALOG_CHANGED_KIND]: createCatalogChangedHandler({ writeLog: options.writeLog }),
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
