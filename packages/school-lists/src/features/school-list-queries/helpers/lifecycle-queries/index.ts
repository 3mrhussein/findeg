import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SupplyListStatus } from '@findeg/domain';
import type {
  CreateSupplyListDraftInput,
  SupplyListItemInput,
  UpdateSupplyListDraftInput,
} from '@findeg/db/types';
import {
  schoolSupplyListItems,
  schoolSupplyLists,
  type SchoolSupplyListItemRow,
  type SchoolSupplyListRow,
} from '@findeg/db/schema/school-lists';
import {
  resolveSchoolListExecutor,
  type SchoolSupplyListReadExecutor,
  type SchoolSupplyListTransaction,
} from '../../../../helpers/database';

export type SupplyListDraftInput = CreateSupplyListDraftInput;
export type SupplyListDraftPatch = UpdateSupplyListDraftInput;

export interface SchoolSupplyListIndexFilters {
  businessPartnerId?: number;
  academicYear?: string;
  grade?: string;
  status?: SupplyListStatus;
}

export interface SchoolSupplyListCountedRow extends SchoolSupplyListRow {
  itemCount: number;
}

/** Lists every version (draft, published, archived) for one partner school. */
export async function listSupplyListsForPartner(
  executor: SchoolSupplyListReadExecutor,
  businessPartnerId: number,
): Promise<SchoolSupplyListRow[]> {
  return executor
    .select()
    .from(schoolSupplyLists)
    .where(eq(schoolSupplyLists.businessPartnerId, businessPartnerId))
    .orderBy(
      asc(schoolSupplyLists.academicYear),
      asc(schoolSupplyLists.grade),
      asc(schoolSupplyLists.id),
    );
}

/** Lists supply lists matching filters with per-list item counts via typed `groupBy`. */
export async function listSchoolSupplyListRows(
  executor: SchoolSupplyListReadExecutor,
  filters: SchoolSupplyListIndexFilters = {},
): Promise<SchoolSupplyListCountedRow[]> {
  const conditions = [];
  if (filters.businessPartnerId) {
    conditions.push(eq(schoolSupplyLists.businessPartnerId, filters.businessPartnerId));
  }
  if (filters.academicYear) {
    conditions.push(eq(schoolSupplyLists.academicYear, filters.academicYear));
  }
  if (filters.grade) {
    conditions.push(eq(schoolSupplyLists.grade, filters.grade));
  }
  if (filters.status) {
    conditions.push(eq(schoolSupplyLists.status, filters.status));
  }

  const lists = await executor
    .select()
    .from(schoolSupplyLists)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(
      desc(schoolSupplyLists.createdAt),
      asc(schoolSupplyLists.academicYear),
      asc(schoolSupplyLists.grade),
    );
  if (lists.length === 0) return [];

  const listIds = lists.map((list) => list.id);
  const countRows = await executor
    .select({
      listId: schoolSupplyListItems.listId,
      itemCount: sql<number>`count(${schoolSupplyListItems.id})::int`,
    })
    .from(schoolSupplyListItems)
    .where(inArray(schoolSupplyListItems.listId, listIds))
    .groupBy(schoolSupplyListItems.listId);
  const countsByListId = new Map(countRows.map((row) => [row.listId, row.itemCount]));

  return lists.map((list) => ({
    ...list,
    itemCount: countsByListId.get(list.id) ?? 0,
  }));
}

/** Fetches one school supply list by ID. */
export async function getSupplyList(
  executor: SchoolSupplyListReadExecutor,
  id: number,
): Promise<SchoolSupplyListRow | undefined> {
  const rows = await executor.select().from(schoolSupplyLists).where(eq(schoolSupplyLists.id, id));
  return rows.at(0);
}

/** Batch-fetches school supply lists by ID. Returns `[]` for empty input. */
export async function getSupplyListsByIds(
  ids: number[],
  executor?: SchoolSupplyListReadExecutor,
): Promise<SchoolSupplyListRow[]> {
  if (ids.length === 0) return [];
  const exec = await resolveSchoolListExecutor(executor);
  return exec.select().from(schoolSupplyLists).where(inArray(schoolSupplyLists.id, ids));
}

/** Batch-fetches school supply list items by ID. Returns `[]` for empty input. */
export async function getSupplyListItemsByIds(
  ids: number[],
  executor?: SchoolSupplyListReadExecutor,
): Promise<SchoolSupplyListItemRow[]> {
  if (ids.length === 0) return [];
  const exec = await resolveSchoolListExecutor(executor);
  return exec.select().from(schoolSupplyListItems).where(inArray(schoolSupplyListItems.id, ids));
}

/** Batch-fetches published supply lists for one or more partners. Returns `[]` for empty input. */
export async function getPublishedSupplyListsByPartnerIds(
  partnerIds: number[],
  executor?: SchoolSupplyListReadExecutor,
): Promise<SchoolSupplyListRow[]> {
  if (partnerIds.length === 0) return [];
  const exec = await resolveSchoolListExecutor(executor);
  return exec
    .select()
    .from(schoolSupplyLists)
    .where(
      and(
        inArray(schoolSupplyLists.businessPartnerId, partnerIds),
        eq(schoolSupplyLists.status, 'published'),
      ),
    )
    .orderBy(
      desc(schoolSupplyLists.academicYear),
      asc(schoolSupplyLists.grade),
      asc(schoolSupplyLists.id),
    );
}

/** Fetches one supply list by public code, optionally locking `FOR SHARE` during checkout. */
export async function getSupplyListByPublicCode(
  publicCode: string,
  executor?: SchoolSupplyListReadExecutor,
  { lock }: { lock?: 'share' } = {},
): Promise<SchoolSupplyListRow | undefined> {
  const exec = await resolveSchoolListExecutor(executor);
  const query = exec
    .select()
    .from(schoolSupplyLists)
    .where(eq(schoolSupplyLists.publicCode, publicCode))
    .limit(1);
  const rows = lock === 'share' ? await query.for('share') : await query;
  return rows.at(0);
}

/** Locks one supply list row `FOR UPDATE` inside a transaction. */
export async function lockSupplyList(
  tx: SchoolSupplyListTransaction,
  id: number,
): Promise<SchoolSupplyListRow | undefined> {
  const rows = await tx
    .select()
    .from(schoolSupplyLists)
    .where(eq(schoolSupplyLists.id, id))
    .for('update');
  return rows.at(0);
}

/** Lists items of one supply list ordered by sortOrder then ID, with optional `FOR SHARE` lock. */
export async function getSupplyListItems(
  executor: SchoolSupplyListReadExecutor,
  listId: number,
  { lock }: { lock?: 'share' } = {},
): Promise<SchoolSupplyListItemRow[]> {
  const query = executor
    .select()
    .from(schoolSupplyListItems)
    .where(eq(schoolSupplyListItems.listId, listId))
    .orderBy(asc(schoolSupplyListItems.sortOrder), asc(schoolSupplyListItems.id));
  return lock === 'share' ? query.for('share') : query;
}

/** Finds the incumbent published list for `(businessPartnerId, academicYear, grade)`. */
export async function getPublishedSupplyListInSlot(
  tx: SchoolSupplyListTransaction,
  list: Pick<SchoolSupplyListRow, 'businessPartnerId' | 'academicYear' | 'grade'>,
): Promise<SchoolSupplyListRow | undefined> {
  const rows = await tx
    .select()
    .from(schoolSupplyLists)
    .where(
      and(
        eq(schoolSupplyLists.businessPartnerId, list.businessPartnerId),
        eq(schoolSupplyLists.academicYear, list.academicYear),
        eq(schoolSupplyLists.grade, list.grade),
        eq(schoolSupplyLists.status, 'published'),
      ),
    );
  return rows.at(0);
}

export async function insertSupplyListDraft(
  tx: SchoolSupplyListTransaction,
  input: SupplyListDraftInput,
  sourceListId: number | null = null,
): Promise<SchoolSupplyListRow> {
  const rows = await tx
    .insert(schoolSupplyLists)
    .values({ ...input, sourceListId })
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to insert school_lists.school_supply_lists draft');
  return row;
}

export async function updateSupplyListDraft(
  tx: SchoolSupplyListTransaction,
  id: number,
  patch: SupplyListDraftPatch,
): Promise<SchoolSupplyListRow> {
  const rows = await tx
    .update(schoolSupplyLists)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(schoolSupplyLists.id, id), eq(schoolSupplyLists.status, 'draft')))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Failed to update draft supply list ${String(id)}`);
  return row;
}

export async function insertSupplyListItem(
  tx: SchoolSupplyListTransaction,
  listId: number,
  input: SupplyListItemInput,
): Promise<SchoolSupplyListItemRow> {
  const rows = await tx
    .insert(schoolSupplyListItems)
    .values({ ...input, listId })
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Failed to insert supply list item for list ${String(listId)}`);
  return row;
}

export async function updateSupplyListItem(
  tx: SchoolSupplyListTransaction,
  listId: number,
  id: number,
  patch: Partial<SupplyListItemInput>,
): Promise<SchoolSupplyListItemRow> {
  const rows = await tx
    .update(schoolSupplyListItems)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(schoolSupplyListItems.id, id), eq(schoolSupplyListItems.listId, listId)))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Failed to update supply list item ${String(id)}`);
  return row;
}

export async function deleteSupplyListItem(
  tx: SchoolSupplyListTransaction,
  listId: number,
  id: number,
): Promise<SchoolSupplyListItemRow | undefined> {
  const rows = await tx
    .delete(schoolSupplyListItems)
    .where(and(eq(schoolSupplyListItems.id, id), eq(schoolSupplyListItems.listId, listId)))
    .returning();
  return rows.at(0);
}

export async function snapshotSupplyListItem(
  tx: SchoolSupplyListTransaction,
  id: number,
  snapshot: Pick<
    SchoolSupplyListItemRow,
    'productNameEnSnapshot' | 'productNameArSnapshot' | 'skuSnapshot'
  >,
): Promise<void> {
  await tx
    .update(schoolSupplyListItems)
    .set({ ...snapshot, updatedAt: new Date() })
    .where(eq(schoolSupplyListItems.id, id));
}

export async function publishSupplyList(
  tx: SchoolSupplyListTransaction,
  id: number,
  publicCode: string,
  publishedAt: Date,
  replacesListId: number | null,
): Promise<SchoolSupplyListRow> {
  const rows = await tx
    .update(schoolSupplyLists)
    .set({
      status: 'published',
      publicCode,
      publishedAt,
      replacesListId,
      updatedAt: publishedAt,
    })
    .where(eq(schoolSupplyLists.id, id))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Failed to publish supply list ${String(id)}`);
  return row;
}

export async function archiveSupplyList(
  tx: SchoolSupplyListTransaction,
  id: number,
  archivedAt: Date,
  replacedById: number | null = null,
): Promise<SchoolSupplyListRow> {
  const rows = await tx
    .update(schoolSupplyLists)
    .set({
      status: 'archived',
      archivedAt,
      replacedById,
      updatedAt: archivedAt,
    })
    .where(eq(schoolSupplyLists.id, id))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Failed to archive supply list ${String(id)}`);
  return row;
}

/** True when `error` (or its `cause` chain) violates `uq_supply_list_published_slot`. */
export function isSupplyListSlotTakenError(error: unknown): boolean {
  let current = error;
  while (current && typeof current === 'object') {
    const entry = current as Record<string, unknown>;
    if (entry['code'] === '23505' && entry['constraint_name'] === 'uq_supply_list_published_slot') {
      return true;
    }
    current = entry['cause'];
  }
  return false;
}
