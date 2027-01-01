import { randomUUID } from 'node:crypto';
import { createPartnerMembershipServices, type EnqueueInvitation } from '@findeg/partners';
import { outbox } from '@findeg/platform';
import { PARTNER_INVITATION_KIND, partnerInvitationId } from '@findeg/backend/features/outbox';

/**
 * Writes the Partner Invitation email row on the invitation's own transaction (ADR-0008). The
 * payload holds only the invitation id; the handler mints its own token per send attempt, so the
 * seam's `secret.token` is ignored. A resend is a new fact, so every enqueue gets its own row id.
 * Delivery is handled exclusively by the background worker.
 */
const enqueueInvitationEmail: EnqueueInvitation = async (tx, { invitationId }) => {
  await outbox.enqueue(tx, {
    id: partnerInvitationId(invitationId, randomUUID()),
    kind: PARTNER_INVITATION_KIND,
    payload: { invitationId },
  });
};

/** Invitation services whose invite and resend deliver the email through the Outbox. */
export const createInvitationServices = () =>
  createPartnerMembershipServices({ enqueue: enqueueInvitationEmail }).invitations;
