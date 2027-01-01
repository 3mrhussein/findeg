import { asc, desc, eq } from 'drizzle-orm';
import { paymentMethods, type PaymentMethodRow } from '@findeg/db/schema/payments';
import { resolvePaymentsExecutor, type PaymentsReadExecutor } from '../../helpers/database';

export type { PaymentMethodRow };

/**
 * Lists saved payment methods for a user, default method first then by ID.
 */
export async function getPaymentMethodsByUserId(
  userId: number,
  executor?: PaymentsReadExecutor,
): Promise<PaymentMethodRow[]> {
  const exec = await resolvePaymentsExecutor(executor);
  return exec
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.userId, userId))
    .orderBy(desc(paymentMethods.isDefault), asc(paymentMethods.id));
}
