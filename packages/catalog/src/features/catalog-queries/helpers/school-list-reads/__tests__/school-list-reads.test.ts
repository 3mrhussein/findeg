import { describe, expect, it, vi } from 'vitest';
import {
  findVariantCandidatesForCategory,
  getVariantDisplayDetails,
  listAttributeValuesForCategory,
  lockVariantsForShare,
} from '../index';
import type { CatalogExecutor, CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy', 'for']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('school-list catalog read queries', () => {
  it('finds variant candidates and handles empty variantIds', async () => {
    const exec = {
      select: vi.fn().mockReturnValueOnce(
        chain([
          { variantId: 1, categoryId: 2, attributeKey: 'color', value: 'Blue' },
          { variantId: 1, categoryId: 2, attributeKey: 'size', value: 'A4' },
        ]),
      ),
    } as unknown as CatalogExecutor;

    expect(await findVariantCandidatesForCategory({ variantIds: [] }, exec)).toEqual([]);
    expect(await findVariantCandidatesForCategory({ categoryId: 2 }, exec)).toEqual([
      { variantId: 1, categoryId: 2, attributes: { color: 'Blue', size: 'A4' } },
    ]);
  });

  it('lists attribute values preferring enumValues over in-use values', async () => {
    const exec = {
      selectDistinct: vi.fn().mockReturnValueOnce(
        chain([
          { attributeKey: 'color', enumValues: ['Red', 'Blue'], value: 'Green' },
          { attributeKey: 'size', enumValues: null, value: 'A4' },
          { attributeKey: 'empty', enumValues: [], value: 'ignored' },
        ]),
      ),
    } as unknown as CatalogExecutor;

    expect(await listAttributeValuesForCategory(2, exec)).toEqual([
      { attributeKey: 'color', values: ['Blue', 'Red'] },
      { attributeKey: 'size', values: ['A4'] },
    ]);
  });

  it('locks variants for share and loads variant display details with empty guards', async () => {
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ variantId: 1, productId: 2, sku: 'SKU-1' }]))
        .mockReturnValueOnce(chain([{ variantId: 1, productId: 2, sku: 'SKU-1', price: '10.00' }])),
    } as unknown as CatalogTransaction;

    expect(await lockVariantsForShare(tx, [])).toEqual([]);
    expect(await lockVariantsForShare(tx, [1])).toHaveLength(1);
    expect(await getVariantDisplayDetails([], tx)).toEqual([]);
    expect(await getVariantDisplayDetails([1], tx)).toHaveLength(1);
  });
});
