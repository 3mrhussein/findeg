import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bulkDeleteProducts: vi.fn(),
  setProductStatus: vi.fn(),
}));

vi.mock('@data/products/actions', () => mocks);

import { bulkDeleteAction } from './actions';

describe('bulkDeleteAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns success without calling the backend for an empty selection', async () => {
    expect(await bulkDeleteAction([])).toEqual({ success: true, failedIds: [] });
    expect(mocks.bulkDeleteProducts).not.toHaveBeenCalled();
  });

  it('calls bulkDeleteProducts once atomically for all ids', async () => {
    mocks.bulkDeleteProducts.mockResolvedValueOnce({ success: true });
    expect(await bulkDeleteAction([1, 2, 3])).toEqual({ success: true, failedIds: [] });
    expect(mocks.bulkDeleteProducts).toHaveBeenCalledTimes(1);
    expect(mocks.bulkDeleteProducts).toHaveBeenCalledWith([1, 2, 3]);
  });

  it('returns all ids as failedIds with the refusal reason when atomic delete fails', async () => {
    const reason = 'Cannot delete variant #12 because it has active stock reservations.';
    mocks.bulkDeleteProducts.mockResolvedValueOnce({ success: false, error: reason });

    expect(await bulkDeleteAction([1, 2, 3])).toEqual({
      success: false,
      error: reason,
      failedIds: [1, 2, 3],
    });
  });
});
