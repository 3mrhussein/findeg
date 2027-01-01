import { inArray } from 'drizzle-orm';
import { db } from '../../connection';
import { products, productVariants } from '../../schema';
import type { DbTransaction } from '../transaction';

/** Runs inside the deletion transaction before variant/product rows are removed. */
export type BeforeDeleteVariants = (tx: DbTransaction, variantIds: number[]) => Promise<void>;

export async function bulkDeleteProducts(
  ids: number[],
  beforeDeleteVariants: BeforeDeleteVariants,
): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction(async (tx) => {
    const variantRows = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(inArray(productVariants.productId, ids));
    const variantIds = variantRows.map((row) => row.id);
    if (variantIds.length > 0) {
      await beforeDeleteVariants(tx, variantIds);
    }
    await tx.delete(products).where(inArray(products.id, ids));
  });
}
