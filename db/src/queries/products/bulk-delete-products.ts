import { inArray } from 'drizzle-orm';
import { db } from '../../connection';
import { products, productVariants } from '../../schema';
import type { DbTransaction } from '../transaction';

/**
 * Callback invoked inside the deletion transaction before product variants are deleted.
 * Owning contexts (Inventory, School Lists) run their guards and cleanup via `tx`.
 * Throwing rolls back the entire transaction, including bulk deletes.
 */
export type BeforeVariantsDelete = (variantIds: number[], tx: DbTransaction) => Promise<void>;

export async function bulkDeleteProducts(
  ids: number[],
  options?: { beforeVariantsDelete?: BeforeVariantsDelete },
): Promise<void> {
  if (!ids.length) return;
  await db.transaction(async (tx) => {
    if (options?.beforeVariantsDelete) {
      const variants = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(inArray(productVariants.productId, ids));
      const variantIds = variants.map((v) => v.id);
      if (variantIds.length > 0) {
        await options.beforeVariantsDelete(variantIds, tx);
      }
    }
    await tx.delete(products).where(inArray(products.id, ids));
  });
}
