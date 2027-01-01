import {
  publicCode,
  type Id,
  type SchoolSupplyList as DomainSchoolSupplyList,
  type SchoolSupplyListItem as DomainSchoolSupplyListItem,
} from '@findeg/domain';
import type { SchoolSupplyListItemRow, SchoolSupplyListRow } from '@findeg/db/schema/school-lists';

/** Storage IDs are branded once at the persistence boundary, never inside domain rules. */
export function domainId<Entity extends string>(value: number): Id<Entity> {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError('Expected a positive safe integer id');
  }
  return value as Id<Entity>;
}

export function mapSupplyList(row: SchoolSupplyListRow): DomainSchoolSupplyList {
  return {
    id: domainId<'SchoolSupplyList'>(row.id),
    businessPartnerId: domainId<'BusinessPartner'>(row.businessPartnerId),
    academicYear: row.academicYear,
    grade: row.grade,
    title: { ...row.localizedTitle, en: row.localizedTitle.en ?? '' },
    status: row.status,
    publicCode: row.publicCode === null ? null : publicCode(row.publicCode),
    sourceListId: row.sourceListId === null ? null : domainId<'SchoolSupplyList'>(row.sourceListId),
    replacesListId:
      row.replacesListId === null ? null : domainId<'SchoolSupplyList'>(row.replacesListId),
    replacedById: row.replacedById === null ? null : domainId<'SchoolSupplyList'>(row.replacedById),
  };
}

export function mapSupplyListItem(row: SchoolSupplyListItemRow): DomainSchoolSupplyListItem {
  return {
    id: domainId<'SchoolSupplyListItem'>(row.id),
    supplyListId: domainId<'SchoolSupplyList'>(row.listId),
    defaultVariantId: row.variantId === null ? null : domainId<'ProductVariant'>(row.variantId),
    specification:
      row.exactItem || row.specification === null
        ? null
        : {
            categoryId: domainId<'Category'>(row.specification.categoryId),
            attributes: row.specification.attributes,
          },
    required: row.required,
    quantity: row.quantity,
  };
}
