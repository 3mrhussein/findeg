import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discountRules } from '@findeg/db/schema/pricing';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import {
  copyListOffer,
  deleteListOffer,
  getDiscountRulesByIds,
  getListOffer,
  listActiveDiscountRules,
  upsertListOffer,
} from '../../../index';

describe('@findeg/pricing integration', () => {
  let testDb: TestDatabase;
  let sourceListId: number;
  let targetListId: number;

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const suffix = randomUUID().slice(0, 8);
    const partnerRows = await testDb.sql<{ id: number }[]>`
      insert into partners.business_partners (code, name_en, name_ar)
      values (${`pricing-${suffix}`}, 'Pricing School', 'مدرسة تسعير')
      returning id
    `;
    const partner = partnerRows.at(0);
    if (!partner) throw new Error('Failed to seed partner');

    const lists = await testDb.sql<{ id: number }[]>`
      insert into school_lists.school_supply_lists (business_partner_id, grade, academic_year, localized_title)
      values
        (${partner.id}, 'Grade 1', '2026-2027', '{"en":"List A"}'::jsonb),
        (${partner.id}, 'Grade 2', '2026-2027', '{"en":"List B"}'::jsonb)
      returning id
    `;
    const first = lists.at(0);
    const second = lists.at(1);
    if (!first || !second) throw new Error('Failed to seed supply lists');
    sourceListId = first.id;
    targetListId = second.id;
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('upserts, copies, locks, and deletes list offers and reads active discount rules', async () => {
    const now = new Date('2027-01-01T00:00:00.000Z');
    const codeSuffix = randomUUID().slice(0, 8).toUpperCase();
    await testDb.db
      .transaction(async (tx) => {
        await upsertListOffer(
          tx,
          sourceListId,
          { basisPoints: 1200, startsAt: now, endsAt: null },
          now,
        );
        expect(await getListOffer(tx, sourceListId, { lock: 'share' })).toMatchObject({
          listId: sourceListId,
          basisPoints: 1200,
        });

        await copyListOffer(tx, sourceListId, targetListId, now);
        expect(await getListOffer(tx, targetListId)).toMatchObject({
          listId: targetListId,
          basisPoints: 1200,
        });

        await deleteListOffer(tx, targetListId);
        expect(await getListOffer(tx, targetListId)).toBeUndefined();

        const insertedRules = await tx
          .insert(discountRules)
          .values([
            { code: `ACT-${codeSuffix}`, type: 'percentage', value: '10.00', isActive: true },
            { code: `OFF-${codeSuffix}`, type: 'fixed', value: '5.00', isActive: false },
          ])
          .returning();
        const activeIds = insertedRules.filter((r) => r.isActive).map((r) => r.id);
        const fetchedByIds = await getDiscountRulesByIds(
          insertedRules.map((r) => r.id),
          tx,
        );
        expect(fetchedByIds).toHaveLength(2);

        const active = await listActiveDiscountRules(now, tx);
        expect(active.some((r) => r.id === activeIds.at(0))).toBe(true);
        expect(active.some((r) => r.code === `OFF-${codeSuffix}`)).toBe(false);

        tx.rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('Rollback')) throw err;
      });
  });
});
