import { createGuestAccessService } from '@findeg/orders';
import { enqueue, requireGuestAccessSecret } from '@findeg/backend/features/outbox';
import { createGuestOrderTokens } from '@findeg/backend/features/core';

/**
 * Answers `{ success: true }` for every well-formed lookup, matching order or not, so the response
 * never reveals whether an Order exists (ADR-0008). Delivery is handled by the background worker.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const result = await createGuestAccessService({
    enqueue,
    secret: requireGuestAccessSecret,
    tokens: createGuestOrderTokens(requireGuestAccessSecret),
  }).requestAccess(body);

  if (!result.success) {
    return Response.json(
      { success: false, error: { message: 'Invalid request' } },
      { status: 400 },
    );
  }

  return Response.json({ success: true });
}
