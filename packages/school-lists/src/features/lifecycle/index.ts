import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { findVariantCandidatesForCategory, lockVariantsForShare } from '@findeg/catalog';
import {
  CreateSupplyListDraftSchema as createSupplyListDraftSchema,
  ListOfferSchema as listOfferSchema,
  SupplyListIdSchema as supplyListIdSchema,
  SupplyListItemSchema as supplyListItemSchema,
  UpdateSupplyListDraftSchema as updateSupplyListDraftSchema,
} from '@findeg/db/types';
import type { SchoolSupplyListRow } from '@findeg/db/schema/school-lists';
import {
  archiveSupplyList as archiveDomainSupplyList,
  assertDraftEditable,
  assertStaffListAuthoring,
  cloneSupplyList,
  generatePublicCode,
  publishSupplyList as publishDomainSupplyList,
  type StaffListAuthoringAction,
} from '@findeg/domain';
import { domainId, mapSupplyList, mapSupplyListItem } from '../../helpers/mapping';
import { toCandidateVariant } from '../eligibility/index';
import { schoolListFailure } from '../errors/index';
import { canReadSupplyLists, canWriteSupplyLists } from '../permissions/index';
import {
  archiveSupplyList,
  deleteSupplyListItem,
  getPartnerSchoolProfile,
  getPublishedSupplyListInSlot,
  getSupplyList,
  getSupplyListItems,
  insertSupplyListDraft,
  insertSupplyListItem,
  isSupplyListSlotTakenError,
  listSupplyListsForPartner,
  lockSupplyList,
  publishSupplyList,
  snapshotSupplyListItem,
  updateSupplyListDraft,
  updateSupplyListItem,
} from '../school-list-queries';
import type {
  CreateSupplyListDraftInput,
  ISchoolSupplyListService,
  ListOfferInput,
  PublishedSupplyList,
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
  SchoolSupplyList,
  SchoolSupplyListDatabase,
  SchoolSupplyListTransaction,
  SupplyListError,
  SupplyListItemInput,
  SupplyListResult,
  SupplyListStaffActor,
  UpdateSupplyListDraftInput,
} from '../../types';

function ok<T>(data: T): SupplyListResult<T> {
  return { success: true, data };
}
function fail(error: SupplyListError): { success: false; error: SupplyListError } {
  return { success: false, error };
}

const canWrite = canWriteSupplyLists;
const canRead = canReadSupplyLists;

async function aggregate(
  tx: SchoolSupplyListTransaction,
  row: SchoolSupplyListRow,
): Promise<SchoolSupplyList> {
  return { ...row, items: await getSupplyListItems(tx, row.id) };
}

/**
 * Staff-only School Supply List lifecycle. The Partner School lock serializes
 * slot changes and replacement and pins the status that gates authoring
 * (ADR-0012), the list lock serializes item edits/publication, and database
 * constraints/triggers protect writers outside this service.
 */
export class SchoolSupplyListService implements ISchoolSupplyListService {
  constructor(
    private readonly getDb: () => Promise<SchoolSupplyListDatabase>,
    private readonly clock: () => Date,
    private readonly partnersPort: SchoolListPartnersPort,
    private readonly inventoryPort: SchoolListInventoryPort,
    private readonly pricingPort: SchoolListPricingPort,
  ) {}

  private async lockSchoolPartner(tx: SchoolSupplyListTransaction, partnerId: number) {
    const partner = await this.partnersPort.lockForUpdate(tx, partnerId);
    if (!partner) return undefined;
    const profile = await getPartnerSchoolProfile(tx, partnerId);
    return profile ? partner : undefined;
  }

  async createDraft(actor: SupplyListStaffActor, input: CreateSupplyListDraftInput) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = createSupplyListDraftSchema.safeParse(input);
    if (!parsed.success) return fail('invalid-input');
    const db = await this.getDb();
    return db
      .transaction(async (tx): Promise<SupplyListResult<SchoolSupplyList>> => {
        const partner = await this.lockSchoolPartner(tx, parsed.data.businessPartnerId);
        if (!partner) return fail('partner-school-not-found');
        assertStaffListAuthoring(partner.status, 'draft');
        return ok(await aggregate(tx, await insertSupplyListDraft(tx, parsed.data)));
      })
      .catch(schoolListFailure);
  }

  async cloneToDraft(
    actor: SupplyListStaffActor,
    sourceListId: number,
    input: UpdateSupplyListDraftInput = {},
  ) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = updateSupplyListDraftSchema.safeParse(input);
    if (!parsed.success) return fail('invalid-input');
    return this.withList(sourceListId, 'draft', async (tx, source, partnerStatus) => {
      const sourceItems = await getSupplyListItems(tx, source.id);
      const clone = cloneSupplyList(
        mapSupplyList(source),
        sourceItems.map(mapSupplyListItem),
        partnerStatus,
      );
      const draft = await insertSupplyListDraft(
        tx,
        createSupplyListDraftSchema.strip().parse({ ...source, ...parsed.data }),
        clone.list.sourceListId,
      );
      for (const [index, item] of sourceItems.entries()) {
        const clonedItem = clone.items.at(index);
        if (!clonedItem) throw new Error('Expected cloned supply list item');
        await insertSupplyListItem(tx, draft.id, {
          ...supplyListItemSchema.strip().parse(item),
          variantId: clonedItem.defaultVariantId,
          specification: clonedItem.specification,
          required: clonedItem.required,
          quantity: clonedItem.quantity,
        });
      }
      return ok(await aggregate(tx, draft));
    });
  }

  async updateDraft(
    actor: SupplyListStaffActor,
    listId: number,
    input: UpdateSupplyListDraftInput,
  ) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = updateSupplyListDraftSchema.safeParse(input);
    if (!parsed.success) return fail('invalid-input');
    return this.withDraft(listId, 'draft', async (tx) =>
      ok(await aggregate(tx, await updateSupplyListDraft(tx, listId, parsed.data))),
    );
  }

  async addItem(actor: SupplyListStaffActor, listId: number, input: SupplyListItemInput) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = supplyListItemSchema.safeParse(input);
    if (!parsed.success) return fail('invalid-input');
    return this.withDraft(listId, 'draft', async (tx) =>
      ok(
        await insertSupplyListItem(
          tx,
          listId,
          parsed.data.exactItem ? { ...parsed.data, specification: null } : parsed.data,
        ),
      ),
    );
  }

  async updateItem(
    actor: SupplyListStaffActor,
    listId: number,
    itemId: number,
    input: Partial<SupplyListItemInput>,
  ) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = supplyListItemSchema.partial().safeParse(input);
    if (!parsed.success || !supplyListIdSchema.safeParse(itemId).success)
      return fail('invalid-input');
    return this.withDraft(listId, 'draft', async (tx) => {
      const current = (await getSupplyListItems(tx, listId)).find((item) => item.id === itemId);
      if (!current) return fail('item-not-found');
      const patch =
        (parsed.data.exactItem ?? current.exactItem)
          ? { ...parsed.data, specification: null }
          : parsed.data;
      return ok(await updateSupplyListItem(tx, listId, itemId, patch));
    });
  }

  async removeItem(actor: SupplyListStaffActor, listId: number, itemId: number) {
    if (!canWrite(actor)) return fail('forbidden');
    if (!supplyListIdSchema.safeParse(itemId).success) return fail('invalid-input');
    return this.withDraft(listId, 'draft', async (tx) => {
      const item = await deleteSupplyListItem(tx, listId, itemId);
      return item ? ok(undefined) : fail('item-not-found');
    });
  }

  async reorderItems(actor: SupplyListStaffActor, listId: number, itemIds: number[]) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = z.array(supplyListIdSchema).safeParse(itemIds);
    if (!parsed.success || new Set(parsed.data).size !== parsed.data.length)
      return fail('invalid-input');
    return this.withDraft(listId, 'draft', async (tx, list) => {
      const items = await getSupplyListItems(tx, listId);
      const ids = new Set(items.map((item) => item.id));
      if (items.length !== parsed.data.length || parsed.data.some((id) => !ids.has(id)))
        return fail('invalid-input');
      for (const [sortOrder, id] of parsed.data.entries()) {
        await updateSupplyListItem(tx, listId, id, { sortOrder });
      }
      return ok(await aggregate(tx, list));
    });
  }

  async publish(
    actor: SupplyListStaffActor,
    listId: number,
  ): Promise<SupplyListResult<PublishedSupplyList>> {
    if (!canWrite(actor)) return fail('forbidden');
    try {
      return await this.withDraft(listId, 'publish', async (tx, list, partnerStatus) => {
        const items = await getSupplyListItems(tx, list.id);
        const variantIds = [
          ...new Set(items.flatMap((item) => (item.variantId === null ? [] : [item.variantId]))),
        ];
        const defaults = await lockVariantsForShare(tx, variantIds);
        const candidates = await findVariantCandidatesForCategory({ variantIds }, tx);
        const incumbent = await getPublishedSupplyListInSlot(tx, list);
        const incumbentOffer = incumbent
          ? await this.pricingPort.getListOffer(tx, incumbent.id)
          : null;
        const decision = publishDomainSupplyList({
          list: mapSupplyList(list),
          items: items.map(mapSupplyListItem),
          partnerStatus,
          defaultVariants: candidates.map(toCandidateVariant),
          stock: await this.inventoryPort.getStockFactsByVariantIds(variantIds, tx),
          incumbent: incumbent ? mapSupplyList(incumbent) : null,
          incumbentOffer: incumbentOffer
            ? {
                id: domainId<'ListOffer'>(incumbentOffer.listId),
                supplyListId: domainId<'SchoolSupplyList'>(incumbentOffer.listId),
                basisPoints: incumbentOffer.basisPoints,
                startsAt: incumbentOffer.startsAt,
                endsAt: incumbentOffer.endsAt,
              }
            : null,
          publicCode: generatePublicCode(randomBytes),
        });
        const warnings: PublishedSupplyList['warnings'] = decision.warnings.map((warning) => ({
          code: 'default-out-of-stock',
          listItemId: warning.supplyListItemId,
          variantId: warning.variantId,
        }));

        for (const item of items) {
          const variant = defaults.find((entry) => entry.variantId === item.variantId);
          if (!variant) {
            throw new Error(`Missing catalog variant snapshot for item ${String(item.id)}`);
          }
          await snapshotSupplyListItem(tx, item.id, {
            productNameEnSnapshot: variant.localizedName.en,
            productNameArSnapshot: variant.localizedName.ar ?? null,
            skuSnapshot: variant.sku,
          });
        }
        const now = this.clock();
        if (decision.replaced) {
          await archiveSupplyList(tx, decision.replaced.id, now, decision.replaced.replacedById);
        }
        const nextPublicCode = decision.list.publicCode;
        if (!nextPublicCode) {
          throw new Error('Expected generated public code when publishing supply list');
        }
        const published = await publishSupplyList(
          tx,
          list.id,
          nextPublicCode,
          now,
          decision.list.replacesListId,
        );
        if (decision.offer) {
          await this.pricingPort.upsertListOffer(
            tx,
            published.id,
            {
              basisPoints: decision.offer.basisPoints,
              startsAt: decision.offer.startsAt,
              endsAt: decision.offer.endsAt,
            },
            now,
          );
        }
        return ok({ list: await aggregate(tx, published), warnings });
      });
    } catch (error) {
      if (isSupplyListSlotTakenError(error)) return fail('slot-taken');
      throw error;
    }
  }

  async archive(actor: SupplyListStaffActor, listId: number) {
    if (!canWrite(actor)) return fail('forbidden');
    return this.withList(listId, null, async (tx, list) => {
      archiveDomainSupplyList(mapSupplyList(list));
      return ok(await aggregate(tx, await archiveSupplyList(tx, list.id, this.clock())));
    });
  }

  async getById(actor: SupplyListStaffActor, listId: number) {
    if (!canRead(actor)) return fail('forbidden');
    return this.withList(listId, null, async (tx, list) => ok(await aggregate(tx, list)));
  }

  async listForPartner(actor: SupplyListStaffActor, businessPartnerId: number) {
    if (!canRead(actor)) return fail('forbidden');
    if (!supplyListIdSchema.safeParse(businessPartnerId).success) return fail('invalid-input');
    const db = await this.getDb();
    return ok(await listSupplyListsForPartner(db, businessPartnerId));
  }

  async getOffer(actor: SupplyListStaffActor, listId: number) {
    if (!canRead(actor)) return fail('forbidden');
    return this.withList(listId, null, async (tx, list) =>
      ok((await this.pricingPort.getListOffer(tx, list.id)) ?? null),
    );
  }

  async setOffer(actor: SupplyListStaffActor, listId: number, input: ListOfferInput) {
    if (!canWrite(actor)) return fail('forbidden');
    const parsed = listOfferSchema.safeParse(input);
    if (!parsed.success) return fail('invalid-input');
    return this.withList(listId, null, async (tx, list) =>
      ok(await this.pricingPort.upsertListOffer(tx, list.id, parsed.data, this.clock())),
    );
  }

  async clearOffer(actor: SupplyListStaffActor, listId: number) {
    if (!canWrite(actor)) return fail('forbidden');
    return this.withList(listId, null, async (tx, list) => {
      await this.pricingPort.deleteListOffer(tx, list.id);
      return ok(undefined);
    });
  }

  private async withDraft<T>(
    listId: number,
    action: StaffListAuthoringAction,
    operation: (
      tx: SchoolSupplyListTransaction,
      list: SchoolSupplyListRow,
      partnerStatus: Parameters<typeof assertStaffListAuthoring>[0],
    ) => Promise<SupplyListResult<T>>,
  ) {
    return this.withList(listId, action, (tx, list, partnerStatus) => {
      assertDraftEditable(mapSupplyList(list), partnerStatus);
      return operation(tx, list, partnerStatus);
    });
  }

  private async withList<T>(
    listId: number,
    action: StaffListAuthoringAction | null,
    operation: (
      tx: SchoolSupplyListTransaction,
      list: SchoolSupplyListRow,
      partnerStatus: Parameters<typeof assertStaffListAuthoring>[0],
    ) => Promise<SupplyListResult<T>>,
  ): Promise<SupplyListResult<T>> {
    if (!supplyListIdSchema.safeParse(listId).success) return fail('invalid-input');
    const db = await this.getDb();
    return db
      .transaction(async (tx) => {
        const initial = await getSupplyList(tx, listId);
        if (!initial) return fail('not-found');
        const partner = await this.lockSchoolPartner(tx, initial.businessPartnerId);
        if (!partner) return fail('partner-school-not-found');
        if (action) assertStaffListAuthoring(partner.status, action);
        const list = await lockSupplyList(tx, listId);
        if (!list) return fail('not-found');
        return operation(tx, list, partner.status);
      })
      .catch(schoolListFailure);
  }
}
