import { describe, expect, it, vi } from 'vitest';
import {
  create,
  getById,
  getByProductId,
  getByProductIdPaginated,
  getByUserId,
  getSummaryByProductId,
  hasUserReviewed,
  markHelpful,
  recalculateProductAggregates,
} from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'limit', 'offset', 'values', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog review queries', () => {
  it('reads, summarizes, creates, marks helpful, and recalculates aggregates', async () => {
    const row = { id: 1, productId: 2, userId: 3, rating: '5' };
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([{ count: 1 }]))
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(
          chain([
            {
              averageRating: '4.5',
              totalReviews: 2,
              verifiedReviews: 1,
              rating1: 0,
              rating2: 0,
              rating3: 0,
              rating4: 1,
              rating5: 1,
            },
          ]),
        )
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([{ count: 1 }]))
        // markHelpful (new voter)
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ count: 2 }]))
        // markHelpful (existing voter)
        .mockReturnValueOnce(chain([{ id: 9 }]))
        .mockReturnValueOnce(chain([{ count: 2 }]))
        .mockReturnValueOnce(chain([{ rating: '4.5', count: 2 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogExecutor;

    expect(await getByProductId(2, exec)).toEqual([row]);
    expect(await getByProductIdPaginated(2, { rating: 5, verifiedOnly: true }, exec)).toEqual({
      reviews: [row],
      total: 1,
    });
    expect(await getSummaryByProductId(2, exec)).toMatchObject({
      averageRating: 4.5,
      totalReviews: 2,
      verifiedReviews: 1,
    });
    expect(await getById(1, exec)).toEqual(row);
    expect(await getByUserId(3, exec)).toEqual([row]);
    expect(await hasUserReviewed(2, 3, exec)).toBe(true);
    expect(await create({ productId: 2, userId: 3, rating: 5 }, exec)).toEqual(row);
    expect(await markHelpful(1, 'v1', exec)).toBe(2);
    expect(await markHelpful(1, 'v1', exec)).toBe(2);
    expect(await recalculateProductAggregates(2, exec)).toEqual({ rating: 4.5, reviewsCount: 2 });

    const emptyExec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([])),
      insert: vi.fn().mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;

    expect(await getByProductIdPaginated(2, undefined, emptyExec)).toEqual({
      reviews: [],
      total: 0,
    });
    expect(await getSummaryByProductId(2, emptyExec)).toEqual({
      averageRating: 0,
      totalReviews: 0,
      verifiedReviews: 0,
      histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
    expect(await getById(99, emptyExec)).toBeNull();
    expect(await hasUserReviewed(2, 3, emptyExec)).toBe(false);
    await expect(create({ productId: 2, userId: 3, rating: 5 }, emptyExec)).rejects.toThrow();
    expect(await recalculateProductAggregates(2, emptyExec)).toEqual({
      rating: 0,
      reviewsCount: 0,
    });
  });
});
