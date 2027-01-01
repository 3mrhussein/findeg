import {
  findVariantCandidatesForCategory,
  getVariantDisplayDetails,
  type VariantCandidateRow,
} from '@findeg/catalog';
import {
  PUBLIC_CODE_PATTERN,
  PUBLIC_SUPPLY_LIST_STATUSES,
  listOfferBasisPointsAt,
} from '@findeg/domain';
import { eligibleVariants } from '../eligibility/index';
import {
  getPartnerSchoolProfile,
  getSupplyList,
  getSupplyListByPublicCode,
  getSupplyListItems,
} from '../school-list-queries';
import type {
  ISchoolSupplyListReader,
  PublicSupplyListItem,
  PublicSupplyListOffer,
  PublicSupplyListResult,
  PublicSupplyListVariant,
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
  SchoolSupplyListDatabase,
} from '../../types';

const PUBLIC_STATUS_SET: ReadonlySet<string> = new Set(PUBLIC_SUPPLY_LIST_STATUSES);

function differingAttributes(
  candidate: Record<string, string>,
  reference: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(candidate).filter(([key, value]) => reference[key] !== value),
  );
}

/**
 * Possession of the public code is the only gate. Reads are always live; the
 * caller decides whether to cache.
 */
export class SchoolSupplyListReader implements ISchoolSupplyListReader {
  constructor(
    private readonly getDb: () => Promise<SchoolSupplyListDatabase>,
    private readonly partnersPort: SchoolListPartnersPort,
    private readonly inventoryPort: SchoolListInventoryPort,
    private readonly pricingPort: SchoolListPricingPort,
  ) {}

  async getByPublicCode(publicCode: string): Promise<PublicSupplyListResult> {
    if (!PUBLIC_CODE_PATTERN.test(publicCode)) return { success: false, error: 'not-found' };
    const db = await this.getDb();
    // One snapshot so items, candidates, stock, and offers agree with each other.
    return db.transaction(
      async (tx): Promise<PublicSupplyListResult> => {
        const list = await getSupplyListByPublicCode(publicCode, tx);
        if (!list || !PUBLIC_STATUS_SET.has(list.status)) {
          return { success: false, error: 'not-found' };
        }

        const [partners, profile, rawItems, replacement] = await Promise.all([
          this.partnersPort.getByIds(tx, [list.businessPartnerId]),
          getPartnerSchoolProfile(tx, list.businessPartnerId),
          getSupplyListItems(tx, list.id),
          list.replacedById !== null
            ? getSupplyList(tx, list.replacedById)
            : Promise.resolve(undefined),
        ]);
        const partner = partners.at(0);
        if (!partner) return { success: false, error: 'not-found' };

        const replacementPublicCode = replacement?.publicCode ?? null;
        // A published default is frozen, so a null variant only means the variant was deleted.
        const items = rawItems.flatMap((item) =>
          item.variantId === null ? [] : [{ ...item, variantId: item.variantId }],
        );

        const defaultIds = [...new Set(items.map((item) => item.variantId))];
        const categoryIds = new Set(
          items.flatMap((item) =>
            !item.exactItem && item.specification ? [item.specification.categoryId] : [],
          ),
        );
        const pools = new Map<number, VariantCandidateRow[]>();
        for (const categoryId of categoryIds) {
          pools.set(categoryId, await findVariantCandidatesForCategory({ categoryId }, tx));
        }
        const defaults = new Map(
          (await findVariantCandidatesForCategory({ variantIds: defaultIds }, tx)).map((c) => [
            c.variantId,
            c,
          ]),
        );

        const perItem = items.map((item) => {
          const pool =
            !item.exactItem && item.specification
              ? (pools.get(item.specification.categoryId) ?? [])
              : [...defaults.values()];
          const defaultBaseUnitQuantity = defaults.get(item.variantId)?.baseUnitQuantity;
          return {
            item,
            eligible: eligibleVariants({ ...item, defaultBaseUnitQuantity }, pool),
          };
        });

        const variantIds = [
          ...new Set([
            ...defaultIds,
            ...perItem.flatMap((p) => p.eligible.map((c) => c.variantId)),
          ]),
        ];
        const [details, availability, offerRow] = await Promise.all([
          getVariantDisplayDetails(variantIds, tx),
          this.inventoryPort.getAvailableQuantitiesByVariantIds(variantIds, tx),
          this.pricingPort.getListOffer(tx, list.id),
        ]);
        const detailsById = new Map(details.map((d) => [d.variantId, d]));
        const toVariant = (variantId: number): PublicSupplyListVariant => {
          const d = detailsById.get(variantId);
          if (!d) throw new Error(`Variant ${String(variantId)} is missing from the list read`);
          return {
            variantId,
            sku: d.sku,
            name: d.productName,
            variantLabel: d.variantLabel,
            brand: d.brandName,
            price: d.price,
            inStock: (availability.get(variantId) ?? 0) >= 1,
          };
        };

        const publicItems: PublicSupplyListItem[] = perItem.map(({ item, eligible }) => {
          const reference = defaults.get(item.variantId)?.attributes ?? {};
          return {
            id: item.id,
            required: item.required,
            quantity: item.quantity,
            exactItem: item.exactItem,
            specification: item.exactItem ? null : item.specification,
            label: item.localizedLabel,
            note: item.localizedNote,
            defaultVariant: toVariant(item.variantId),
            eligibleVariants: eligible.map((c) => ({
              ...toVariant(c.variantId),
              differingAttributes: differingAttributes(c.attributes, reference),
            })),
          };
        });

        const activeBasisPoints = offerRow ? listOfferBasisPointsAt(offerRow, new Date()) : null;
        const offer: PublicSupplyListOffer | null =
          activeBasisPoints !== null && offerRow
            ? {
                basisPoints: activeBasisPoints,
                startsAt: offerRow.startsAt.toISOString(),
                endsAt: offerRow.endsAt ? offerRow.endsAt.toISOString() : null,
              }
            : null;

        return {
          success: true,
          data: {
            id: list.id,
            publicCode,
            status: list.status === 'archived' ? 'archived' : 'published',
            grade: list.grade,
            academicYear: list.academicYear,
            title: list.localizedTitle,
            description: list.localizedDescription,
            heroImageUrl: list.heroImageUrl,
            school: {
              id: partner.id,
              nameEn: partner.nameEn,
              nameAr: partner.nameAr,
              logoUrl: profile?.logoUrl ?? null,
            },
            replacementPublicCode,
            offer,
            items: publicItems,
          },
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
}
