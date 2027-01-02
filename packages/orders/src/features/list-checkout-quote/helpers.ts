import {
  findVariantCandidatesForCategory,
  getVariantDisplayDetails,
  lockVariantsForShare,
} from '@findeg/catalog';
import {
  isLineQuantity,
  moneyFromDecimal,
  priceQuote,
  publicCode,
  sku,
  type Quote,
  type SupplyListId,
  type SupplyListItemId,
  type VariantId,
} from '@findeg/domain';
import { getListOffer } from '@findeg/pricing';
import {
  eligibleVariants,
  getSupplyListByPublicCode,
  getSupplyListItems,
} from '@findeg/school-lists';
import {
  resolveOrderExecutor,
  type OrderReadExecutor,
  type OrderTransaction,
} from '../../helpers/database';
import { ListUnavailableError, SelectionInvalidError } from '../checkout-errors/helpers';
import type { ListCheckoutLine } from '../checkout-input/types';
import type { CatalogVariantMetadata, ListAttribution, ListQuoteCalculation } from './types';

const invalidIds = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);

/**
 * Re-quotes one School Supply List selection using public APIs of `@findeg/school-lists`,
 * `@findeg/catalog`, and `@findeg/pricing` (zero cross-schema JOINs). When given an acceptance
 * transaction, list/item/variant/offer rows are held `FOR SHARE` until commit.
 */
export async function calculateListQuote(
  input: { publicCode: string; lines: ListCheckoutLine[] },
  tx?: OrderTransaction,
  now: Date = new Date(),
): Promise<ListQuoteCalculation> {
  const executor: OrderReadExecutor = await resolveOrderExecutor(tx);
  const list = await getSupplyListByPublicCode(
    input.publicCode,
    executor,
    tx ? { lock: 'share' } : undefined,
  );
  if (!list || list.status !== 'published' || !list.publicCode || !list.publishedAt) {
    throw new ListUnavailableError();
  }

  const items = await getSupplyListItems(executor, list.id, tx ? { lock: 'share' } : undefined);
  const itemById = new Map(items.map((item) => [item.id, item]));

  const failures: number[] = [];
  const selections: Array<{ line: ListCheckoutLine; item: (typeof items)[number] }> = [];
  const seen = new Set<number>();
  if (input.lines.length === 0) throw new SelectionInvalidError([]);
  for (const line of input.lines) {
    const item = itemById.get(line.listItemId);
    if (
      !Number.isSafeInteger(line.listItemId) ||
      !Number.isSafeInteger(line.variantId) ||
      line.variantId < 1 ||
      !isLineQuantity(line.quantity) ||
      seen.has(line.listItemId) ||
      !item
    ) {
      failures.push(line.listItemId);
    } else {
      selections.push({ line, item });
    }
    seen.add(line.listItemId);
  }
  if (failures.length > 0) throw new SelectionInvalidError(invalidIds(failures));

  const variantIds = [...new Set(input.lines.map((line) => line.variantId))].sort((a, b) => a - b);
  if (tx) {
    const locked = await lockVariantsForShare(tx, variantIds);
    const inactive = locked.some((row) => !row.variantActive || !row.productActive);
    if (inactive || locked.length !== variantIds.length) {
      const activeIds = new Set(
        locked.filter((row) => row.variantActive && row.productActive).map((row) => row.variantId),
      );
      const bad = selections
        .filter(({ line }) => !activeIds.has(line.variantId))
        .map(({ line }) => line.listItemId);
      throw new SelectionInvalidError(invalidIds(bad));
    }
  }

  const defaultVariantIds = [
    ...new Set(selections.flatMap(({ item }) => (item.variantId !== null ? [item.variantId] : []))),
  ];
  const detailVariantIds = [...new Set([...variantIds, ...defaultVariantIds])].sort(
    (a, b) => a - b,
  );
  const [candidates, displayDetails] = await Promise.all([
    findVariantCandidatesForCategory({ variantIds }, executor),
    getVariantDisplayDetails(detailVariantIds, executor),
  ]);
  const candidateById = new Map(candidates.map((candidate) => [candidate.variantId, candidate]));
  const detailById = new Map(displayDetails.map((detail) => [detail.variantId, detail]));

  const eligibleSelections: Array<{
    line: ListCheckoutLine;
    item: (typeof items)[number];
    detail: (typeof displayDetails)[number];
  }> = [];
  for (const { line, item } of selections) {
    const candidate = candidateById.get(line.variantId);
    const detail = detailById.get(line.variantId);
    const defaultDetail = item.variantId !== null ? detailById.get(item.variantId) : undefined;
    if (
      item.variantId === null ||
      !candidate ||
      !detail ||
      eligibleVariants(
        {
          variantId: item.variantId,
          exactItem: item.exactItem,
          specification: item.specification,
          defaultBaseUnitQuantity: defaultDetail?.baseUnitQuantity,
        },
        [candidate],
      ).length !== 1
    ) {
      failures.push(line.listItemId);
    } else {
      eligibleSelections.push({ line, item, detail });
    }
  }
  if (failures.length > 0) throw new SelectionInvalidError(invalidIds(failures));

  const offer = await getListOffer(executor, list.id, tx ? { lock: 'share' } : {});
  const quote: Quote = priceQuote(
    {
      kind: 'list',
      supplyListId: list.id as SupplyListId,
      publicCode: publicCode(list.publicCode),
      offer: offer ?? null,
    },
    eligibleSelections.map(({ line, item, detail }) => {
      const name = detail.productName as Record<string, string>;
      return {
        variantId: line.variantId as VariantId,
        quantity: line.quantity,
        unitPrice: moneyFromDecimal(detail.price),
        productName: name.en || name.ar || '',
        sku: sku(detail.sku),
        listItem: {
          supplyListItemId: line.listItemId as SupplyListItemId,
          defaultVariantId: item.variantId as VariantId,
        },
      };
    }),
    now,
  );

  return {
    quote,
    variantMap: new Map(
      displayDetails.map((detail) => [
        detail.variantId,
        {
          id: detail.variantId,
          productId: detail.productId,
          sku: detail.sku,
          localizedLabel: detail.variantLabel,
          productName: detail.productName,
        } satisfies CatalogVariantMetadata,
      ]),
    ),
    attribution: {
      schoolSupplyListId: list.id,
      schoolSupplyListPublicCode: list.publicCode,
      schoolSupplyListPublishedAt: list.publishedAt,
      businessPartnerId: list.businessPartnerId,
      items: new Map(
        items.flatMap((item) =>
          item.variantId === null
            ? []
            : [[item.id, { defaultVariantId: item.variantId, exactItem: item.exactItem }] as const],
        ),
      ),
      listOfferBasisPoints: quote.source.kind === 'list' ? quote.source.listOfferBasisPoints : null,
    } satisfies ListAttribution,
  };
}
