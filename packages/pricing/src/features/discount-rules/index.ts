import { and, asc, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { discountRules, type DiscountRuleRecord } from '@findeg/db/schema/pricing';
import { resolvePricingExecutor, type PricingReadExecutor } from '../../helpers/database';

export type DiscountRuleRow = DiscountRuleRecord;

/**
 * Lists active discount rules whose validity window covers `now`, ordered by ID.
 */
export async function listActiveDiscountRules(
  now: Date = new Date(),
  executor?: PricingReadExecutor,
): Promise<DiscountRuleRow[]> {
  const exec = await resolvePricingExecutor(executor);
  return exec
    .select()
    .from(discountRules)
    .where(
      and(
        eq(discountRules.isActive, true),
        or(isNull(discountRules.startDate), lte(discountRules.startDate, now)),
        or(isNull(discountRules.endDate), gte(discountRules.endDate, now)),
      ),
    )
    .orderBy(asc(discountRules.id));
}

/**
 * Fetches discount rules by a batch of IDs, ordered by ID. Returns `[]` for empty input.
 */
export async function getDiscountRulesByIds(
  ids: number[],
  executor?: PricingReadExecutor,
): Promise<DiscountRuleRow[]> {
  if (ids.length === 0) return [];
  const exec = await resolvePricingExecutor(executor);
  return exec
    .select()
    .from(discountRules)
    .where(inArray(discountRules.id, ids))
    .orderBy(asc(discountRules.id));
}
