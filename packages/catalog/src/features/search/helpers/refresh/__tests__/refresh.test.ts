import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import {
  rebuildSearchIndex,
  refreshSearchForBrand,
  refreshSearchForCategory,
  refreshSearchForProduct,
} from '../index';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'where', 'orderBy', 'limit', 'set']) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return obj;
}

describe('search refresh helpers', () => {
  const updateChain = chain(undefined);
  const exec = {
    select: vi.fn(),
    update: vi.fn().mockReturnValue(updateChain),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    exec.update.mockReturnValue(updateChain);
  });

  it('refreshes search fields for a single product using batched lookups', async () => {
    exec.select
      .mockReturnValueOnce(
        chain([
          {
            id: 1,
            localizedName: { en: 'Pilot Pen', ar: 'قلم بايلوت' },
            localizedDescription: { en: 'Gel ink', ar: 'حبر جل' },
            localizedLongDescription: { en: '', ar: '' },
            brandId: 10,
            categoryId: 20,
          },
        ]),
      )
      .mockReturnValueOnce(
        chain([{ productId: 1, sku: 'PIL-1', localizedLabel: { en: 'Blue', ar: 'أزرق' } }]),
      )
      .mockReturnValueOnce(chain([{ id: 10, localizedName: { en: 'Pilot', ar: 'بايلوت' } }]))
      .mockReturnValueOnce(chain([{ id: 20, localizedName: { en: 'Pens', ar: 'أقلام' } }]));

    const result = await refreshSearchForProduct(1, exec as unknown as CatalogExecutor);

    expect(result).toEqual({ updatedCount: 1 });
    expect(updateChain.set).toHaveBeenCalledWith({
      searchName: 'pilot pen | قلم بايلوت',
      searchText: 'pilot pen قلم بايلوت gel ink حبر جل pil-1 pilot بايلوت pens اقلام blue ازرق',
    });
  });

  it('returns zero updatedCount when target brand or category has no products or is missing', async () => {
    exec.select.mockReturnValueOnce(chain([]));
    expect(await refreshSearchForBrand(99, exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 0,
    });

    exec.select.mockReturnValueOnce(chain([]));
    expect(await refreshSearchForCategory(99, exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 0,
    });

    exec.select.mockReturnValueOnce(chain([{ id: 5, path: '/5/' }])).mockReturnValueOnce(chain([]));
    expect(await refreshSearchForCategory(5, exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 0,
    });
  });

  it('refreshes products across a brand, category tree, and full rebuild without brand/category rows', async () => {
    // Brand with product having null brandId and categoryId
    exec.select
      .mockReturnValueOnce(chain([{ id: 2 }]))
      .mockReturnValueOnce(
        chain([
          {
            id: 2,
            localizedName: { en: 'Plain Item', ar: 'Plain Item' },
            localizedDescription: { en: '', ar: '' },
            localizedLongDescription: { en: '', ar: '' },
            brandId: null,
            categoryId: null,
          },
        ]),
      )
      .mockReturnValueOnce(chain([]));

    expect(await refreshSearchForBrand(10, exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 1,
    });

    // Category with descendants
    exec.select
      .mockReturnValueOnce(chain([{ id: 20, path: '/20/' }]))
      .mockReturnValueOnce(chain([{ id: 20 }, { id: 21 }]))
      .mockReturnValueOnce(chain([{ id: 3 }]))
      .mockReturnValueOnce(
        chain([
          {
            id: 3,
            localizedName: { en: 'Ruler', ar: 'مسطرة' },
            localizedDescription: { en: '', ar: '' },
            localizedLongDescription: { en: '', ar: '' },
            brandId: null,
            categoryId: 21,
          },
        ]),
      )
      .mockReturnValueOnce(chain([]))
      .mockReturnValueOnce(chain([{ id: 21, localizedName: { en: 'Tools', ar: 'أدوات' } }]));

    expect(await refreshSearchForCategory(20, exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 1,
    });

    // Rebuild index when empty
    exec.select.mockReturnValueOnce(chain([]));
    expect(await rebuildSearchIndex(exec as unknown as CatalogExecutor)).toEqual({
      updatedCount: 0,
    });
  });
});
