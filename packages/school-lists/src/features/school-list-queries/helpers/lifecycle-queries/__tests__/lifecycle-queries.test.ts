import { describe, expect, it, vi } from 'vitest';
import {
  archiveSupplyList,
  deleteSupplyListItem,
  getPublishedSupplyListInSlot,
  getPublishedSupplyListsByPartnerIds,
  getSupplyList,
  getSupplyListByPublicCode,
  getSupplyListItems,
  getSupplyListItemsByIds,
  getSupplyListsByIds,
  insertSupplyListDraft,
  insertSupplyListItem,
  isSupplyListSlotTakenError,
  listSchoolSupplyListRows,
  listSupplyListsForPartner,
  lockSupplyList,
  publishSupplyList,
  snapshotSupplyListItem,
  updateSupplyListDraft,
  updateSupplyListItem,
} from '../index';
import type {
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from '../../../../../helpers/database';

function makeSelectExecutor(result: unknown) {
  const forFn = vi.fn().mockResolvedValue(result);
  const orderBy = vi.fn().mockReturnValue(Object.assign(Promise.resolve(result), { for: forFn }));
  const where = vi.fn().mockReturnValue(
    Object.assign(Promise.resolve(result), {
      orderBy,
      for: forFn,
      limit: vi.fn().mockReturnValue(Object.assign(Promise.resolve(result), { for: forFn })),
    }),
  );
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  return { select };
}

describe('lifecycle-queries', () => {
  it('short-circuits batch reads for empty ID arrays', async () => {
    const exec = makeSelectExecutor([]);
    const executor = exec as unknown as SchoolSupplyListReadExecutor;
    expect(await getSupplyListsByIds([], executor)).toEqual([]);
    expect(await getSupplyListItemsByIds([], executor)).toEqual([]);
    expect(await getPublishedSupplyListsByPartnerIds([], executor)).toEqual([]);
    expect(exec.select).not.toHaveBeenCalled();
  });

  it('executes reads, locks, item counts, and mutations cleanly', async () => {
    const row = { id: 1, businessPartnerId: 2, status: 'published' };
    const exec = makeSelectExecutor([row]);
    const executor = exec as unknown as SchoolSupplyListReadExecutor;
    const tx = exec as unknown as SchoolSupplyListTransaction;

    expect(await listSupplyListsForPartner(executor, 2)).toEqual([row]);
    expect(await getSupplyList(executor, 1)).toEqual(row);
    expect(await getSupplyListsByIds([1], executor)).toEqual([row]);
    expect(await getSupplyListItemsByIds([1], executor)).toEqual([row]);
    expect(await getPublishedSupplyListsByPartnerIds([2], executor)).toEqual([row]);
    expect(await getSupplyListByPublicCode('CODE', executor)).toEqual(row);
    expect(await getSupplyListByPublicCode('CODE', executor, { lock: 'share' })).toEqual(row);
    expect(await lockSupplyList(tx, 1)).toEqual(row);
    expect(await getSupplyListItems(executor, 1)).toEqual([row]);
    expect(await getSupplyListItems(executor, 1, { lock: 'share' })).toEqual([row]);
    expect(
      await getPublishedSupplyListInSlot(tx, {
        businessPartnerId: 2,
        academicYear: '2026',
        grade: 'G1',
      }),
    ).toEqual(row);

    const emptyExec = makeSelectExecutor([]);
    expect(
      await listSchoolSupplyListRows(emptyExec as unknown as SchoolSupplyListReadExecutor),
    ).toEqual([]);

    const lists = [{ id: 1, businessPartnerId: 2, status: 'draft' }];
    const counts = [{ listId: 1, itemCount: 4 }];
    const countSelect = vi
      .fn()
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ orderBy: () => Promise.resolve(lists) }) }),
      })
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ groupBy: () => Promise.resolve(counts) }) }),
      });
    expect(
      await listSchoolSupplyListRows(
        { select: countSelect } as unknown as SchoolSupplyListReadExecutor,
        { businessPartnerId: 2, academicYear: '2026', grade: 'G1', status: 'draft' },
      ),
    ).toEqual([{ ...lists[0], itemCount: 4 }]);

    const returning = vi.fn().mockResolvedValue([row]);
    const writeTx = {
      insert: vi.fn().mockReturnValue({ values: () => ({ returning }) }),
      update: vi.fn().mockReturnValue({
        set: () => ({
          where: () => Object.assign(Promise.resolve(undefined), { returning }),
        }),
      }),
      delete: vi.fn().mockReturnValue({ where: () => ({ returning }) }),
    } as unknown as SchoolSupplyListTransaction;

    expect(
      await insertSupplyListDraft(writeTx, {
        businessPartnerId: 2,
        grade: 'G1',
        academicYear: '2026',
        localizedTitle: { en: 'L' },
      }),
    ).toEqual(row);
    expect(await updateSupplyListDraft(writeTx, 1, { grade: 'G2' })).toEqual(row);
    expect(await insertSupplyListItem(writeTx, 1, { localizedLabel: { en: 'Pen' } })).toEqual(row);
    expect(await updateSupplyListItem(writeTx, 1, 2, { quantity: 3 })).toEqual(row);
    expect(await deleteSupplyListItem(writeTx, 1, 2)).toEqual(row);
    await snapshotSupplyListItem(writeTx, 2, {
      productNameEnSnapshot: 'Pen',
      productNameArSnapshot: null,
      skuSnapshot: 'SKU',
    });
    expect(await publishSupplyList(writeTx, 1, 'CODE', new Date(), null)).toEqual(row);
    expect(await archiveSupplyList(writeTx, 1, new Date(), null)).toEqual(row);

    expect(
      isSupplyListSlotTakenError({
        cause: { code: '23505', constraint_name: 'uq_supply_list_published_slot' },
      }),
    ).toBe(true);
    expect(isSupplyListSlotTakenError({ code: '23505', constraint_name: 'other' })).toBe(false);
    expect(isSupplyListSlotTakenError(null)).toBe(false);
  });
});
