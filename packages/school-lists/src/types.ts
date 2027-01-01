import type {
  CreateSupplyListDraftInput,
  ListOfferInput,
  SupplyListItemInput,
  UpdateSupplyListDraftInput,
} from '@findeg/db/types';
import type { SchoolSupplyListItemRow, SchoolSupplyListRow } from '@findeg/db/schema/school-lists';
import type {
  BusinessPartnerStatus,
  PUBLIC_SUPPLY_LIST_STATUSES,
  StockBalance,
  SupplyListStatus,
  Warehouse,
} from '@findeg/domain';
import type {
  SchoolSupplyListDatabase,
  SchoolSupplyListExecutor,
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from './helpers/database';

export type {
  CreateSupplyListDraftInput,
  UpdateSupplyListDraftInput,
  SupplyListItemInput,
  ListOfferInput,
} from '@findeg/db/types';
export type {
  SchoolSupplyListDatabase,
  SchoolSupplyListExecutor,
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from './helpers/database';

export interface SchoolSupplyListIndexFilters {
  businessPartnerId?: number;
  academicYear?: string;
  grade?: string;
  status?: SupplyListStatus;
}

export interface SchoolSupplyListIndexRow {
  id: number;
  businessPartnerId: number;
  businessPartnerNameEn: string;
  businessPartnerNameAr: string;
  businessPartnerCode: string;
  businessPartnerStatus: string;
  grade: string;
  academicYear: string;
  localizedTitle: { en?: string; ar?: string };
  localizedDescription: { en?: string; ar?: string } | null;
  status: SupplyListStatus;
  publicCode: string | null;
  itemCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SchoolListPartnerSummary {
  id: number;
  code: string;
  nameEn: string;
  nameAr: string;
  status: BusinessPartnerStatus;
}

/**
 * Narrow port for reading/locking `partners.business_partners` (owned by L6 `@findeg/partners`),
 * wired at L7 composition roots.
 */
export interface SchoolListPartnersPort {
  getByIds(
    executor: SchoolSupplyListReadExecutor,
    ids: number[],
  ): Promise<SchoolListPartnerSummary[]>;
  getByCode(
    executor: SchoolSupplyListReadExecutor,
    code: string,
  ): Promise<SchoolListPartnerSummary | undefined>;
  lockForUpdate(
    tx: SchoolSupplyListTransaction,
    id: number,
  ): Promise<SchoolListPartnerSummary | undefined>;
}

export interface SchoolListStockFacts {
  balances: StockBalance[];
  warehouses: Warehouse[];
}

/**
 * Narrow port for `inventory.*` reads (owned by peer L3 `@findeg/inventory`),
 * wired at L7 composition roots.
 */
export interface SchoolListInventoryPort {
  getAvailableQuantitiesByVariantIds(
    variantIds: number[],
    executor?: SchoolSupplyListExecutor,
  ): Promise<Map<number, number>>;
  getStockFactsByVariantIds(
    variantIds: number[],
    executor?: SchoolSupplyListExecutor,
  ): Promise<SchoolListStockFacts>;
}

export interface SchoolListOfferRow {
  listId: number;
  basisPoints: number;
  startsAt: Date;
  endsAt: Date | null;
  updatedAt: Date;
}

export interface SchoolListOfferTerms {
  basisPoints: number;
  startsAt: Date;
  endsAt: Date | null;
}

/**
 * Narrow port for `pricing.list_offers` (owned by L4 `@findeg/pricing`),
 * wired at L7 composition roots.
 */
export interface SchoolListPricingPort {
  getListOffer(
    executor: SchoolSupplyListReadExecutor,
    listId: number,
    options?: { lock?: 'share' },
  ): Promise<SchoolListOfferRow | undefined>;
  upsertListOffer(
    tx: SchoolSupplyListTransaction,
    listId: number,
    terms: SchoolListOfferTerms,
    now: Date,
  ): Promise<SchoolListOfferRow>;
  deleteListOffer(tx: SchoolSupplyListTransaction, listId: number): Promise<void>;
}

/** Result metadata for cache integration; the package never calls Next.js APIs (spec #434). */
type ServiceResult<T> = {
  success: true;
  data?: T;
  cachePaths?: string[];
  cacheTags?: string[];
  cacheConfig?: { tags: string[]; lifetime: number };
};

/** Localized text as stored on a list (`en` and `ar`, either may be absent). */
type TranslationMap = SchoolSupplyListRow['localizedTitle'];

export interface SchoolFilterOptions {
  governorates: string[];
  schoolTypes: string[];
  academicSystems: string[];
}

export interface SchoolSearchParams {
  query?: string;
  governorate?: string;
  schoolType?: string;
  academicSystem?: string;
  /** Only schools with at least one published list. */
  withPublishedLists?: boolean;
  page: number;
  pageSize: number;
}

/** A Partner School in the directory. `code` is its Business Partner code, used in its URL. */
export interface SchoolSearchResult {
  code: string;
  nameEn: string;
  nameAr: string;
  governorate: string | null;
  area: string | null;
  schoolType: string | null;
  academicSystem: string | null;
  logoUrl: string | null;
  publishedListCount: number;
}

/** A published School Supply List, opened at `/lists/<publicCode>`. */
export interface SchoolProfileList {
  grade: string;
  academicYear: string;
  localizedTitle: SchoolSupplyListRow['localizedTitle'];
  localizedDescription: SchoolSupplyListRow['localizedDescription'];
  heroImageUrl: string | null;
  publicCode: string;
}

export interface SchoolProfile extends Omit<SchoolSearchResult, 'publishedListCount'> {
  /** Published lists only: drafts and archived lists never appear. */
  lists: SchoolProfileList[];
}

export interface ISchoolDirectory {
  searchSchools(
    params: SchoolSearchParams,
  ): Promise<{ items: SchoolSearchResult[]; totalCount: number }>;
  getByCode(code: string): Promise<SchoolProfile | null>;
  getFilterOptions(): Promise<SchoolFilterOptions>;
}

export type PublicSupplyListStatus = (typeof PUBLIC_SUPPLY_LIST_STATUSES)[number];

export interface PublicSupplyListVariant {
  variantId: number;
  sku: string;
  name: TranslationMap;
  variantLabel: TranslationMap;
  brand: TranslationMap | null;
  /** Informational base price as a decimal string; the checkout quote is authoritative. */
  price: string;
  /** Available quantity summed across active warehouses is at least 1. */
  inStock: boolean;
}

export interface PublicSupplyListEligibleVariant extends PublicSupplyListVariant {
  /** Attribute key → value, only where this variant differs from the item's default. */
  differingAttributes: Record<string, string>;
}

export interface PublicSupplyListItem {
  id: number;
  required: boolean;
  quantity: number;
  exactItem: boolean;
  specification: { categoryId: number; attributes: Record<string, string> } | null;
  label: TranslationMap;
  note: TranslationMap | null;
  defaultVariant: PublicSupplyListVariant;
  eligibleVariants: PublicSupplyListEligibleVariant[];
}

export interface PublicSupplyListOffer {
  basisPoints: number;
  startsAt: string;
  endsAt: string | null;
}

export interface PublicSupplyList {
  id: number;
  publicCode: string;
  status: PublicSupplyListStatus;
  grade: string;
  academicYear: string;
  title: TranslationMap;
  description: TranslationMap | null;
  heroImageUrl: string | null;
  school: { id: number; nameEn: string; nameAr: string; logoUrl: string | null };
  /** Set when an archived list was replaced by a newer one. */
  replacementPublicCode: string | null;
  /** Active List Offer (ADR-0007); null when none exists or inactive. */
  offer: PublicSupplyListOffer | null;
  items: PublicSupplyListItem[];
}

export type PublicSupplyListResult =
  { success: true; data: PublicSupplyList } | { success: false; error: 'not-found' };

/** Anonymous, live (uncached) read of a published or archived list by its public code. */
export interface ISchoolSupplyListReader {
  getByPublicCode(publicCode: string): Promise<PublicSupplyListResult>;
}

/** A resolved Staff session; Partner membership never grants lifecycle access. */
export interface SupplyListStaffActor {
  kind: 'staff';
  userId: number;
  activeRoleIds?: readonly string[];
  permissionCodes?: readonly string[];
}

export interface SchoolSupplyList extends SchoolSupplyListRow {
  items: SchoolSupplyListItemRow[];
}

export type SupplyListError =
  | 'forbidden'
  | 'invalid-input'
  | 'partner-school-not-found'
  /** The owning Business Partner's status forbids this authoring action (ADR-0012). */
  | 'partner-status-not-allowed'
  | 'not-found'
  | 'item-not-found'
  | 'not-draft'
  | 'invalid-transition'
  | 'empty-list'
  | 'default-unavailable'
  | 'default-ineligible'
  | 'slot-taken';

/** ServiceResult metadata on success, typed business rejection on failure. */
export type SupplyListResult<T> =
  (ServiceResult<T> & { data: T }) | { success: false; error: SupplyListError };

export interface PublishedSupplyList {
  list: SchoolSupplyList;
  warnings: { code: 'default-out-of-stock'; listItemId: number; variantId: number }[];
}

export interface ISchoolSupplyListService {
  createDraft(
    actor: SupplyListStaffActor,
    input: CreateSupplyListDraftInput,
  ): Promise<SupplyListResult<SchoolSupplyList>>;
  cloneToDraft(
    actor: SupplyListStaffActor,
    sourceListId: number,
    input?: UpdateSupplyListDraftInput,
  ): Promise<SupplyListResult<SchoolSupplyList>>;
  updateDraft(
    actor: SupplyListStaffActor,
    listId: number,
    input: UpdateSupplyListDraftInput,
  ): Promise<SupplyListResult<SchoolSupplyList>>;
  addItem(
    actor: SupplyListStaffActor,
    listId: number,
    input: SupplyListItemInput,
  ): Promise<SupplyListResult<SchoolSupplyListItemRow>>;
  updateItem(
    actor: SupplyListStaffActor,
    listId: number,
    itemId: number,
    input: Partial<SupplyListItemInput>,
  ): Promise<SupplyListResult<SchoolSupplyListItemRow>>;
  removeItem(
    actor: SupplyListStaffActor,
    listId: number,
    itemId: number,
  ): Promise<SupplyListResult<void>>;
  reorderItems(
    actor: SupplyListStaffActor,
    listId: number,
    itemIds: number[],
  ): Promise<SupplyListResult<SchoolSupplyList>>;
  publish(
    actor: SupplyListStaffActor,
    listId: number,
  ): Promise<SupplyListResult<PublishedSupplyList>>;
  archive(actor: SupplyListStaffActor, listId: number): Promise<SupplyListResult<SchoolSupplyList>>;
  getById(actor: SupplyListStaffActor, listId: number): Promise<SupplyListResult<SchoolSupplyList>>;
  listForPartner(
    actor: SupplyListStaffActor,
    businessPartnerId: number,
  ): Promise<SupplyListResult<SchoolSupplyListRow[]>>;
  getOffer(
    actor: SupplyListStaffActor,
    listId: number,
  ): Promise<SupplyListResult<SchoolListOfferRow | null>>;
  setOffer(
    actor: SupplyListStaffActor,
    listId: number,
    input: ListOfferInput,
  ): Promise<SupplyListResult<SchoolListOfferRow>>;
  clearOffer(actor: SupplyListStaffActor, listId: number): Promise<SupplyListResult<void>>;
}

export interface ListCheckoutLine {
  listItemId: number;
  variantId: number;
  quantity: number;
}

export interface ListCheckoutRequest {
  source: 'list';
  publicCode: string;
  lines: ListCheckoutLine[];
}

export type ListCheckoutError =
  | { status: 409; code: 'list-unavailable' }
  | { status: 422; code: 'selection-invalid'; listItemIds: number[] };

export interface SpecificationOption {
  attributeKey: string;
  values: string[];
}

export interface SpecificationVariantCandidate {
  variantId: number;
  categoryId: number | null;
  attributes: Record<string, string>;
}

export interface SchoolListPartnerOption {
  id: number;
  nameEn: string;
  nameAr: string;
  status: BusinessPartnerStatus;
}

export interface IAdminSchoolSupplyListService extends ISchoolSupplyListService {
  listPartnerOptions(
    actor: SupplyListStaffActor,
  ): Promise<SupplyListResult<SchoolListPartnerOption[]>>;
  listAll(
    actor: SupplyListStaffActor,
    filters?: SchoolSupplyListIndexFilters,
  ): Promise<SupplyListResult<SchoolSupplyListIndexRow[]>>;
  listSpecificationOptions(
    actor: SupplyListStaffActor,
    categoryId: number,
  ): Promise<SupplyListResult<SpecificationOption[]>>;
  listVariantCandidates(
    actor: SupplyListStaffActor,
    categoryId: number,
  ): Promise<SupplyListResult<SpecificationVariantCandidate[]>>;
}

export interface SchoolSupplyListDependencies {
  db?: SchoolSupplyListDatabase;
  clock?: () => Date;
  partnersPort?: SchoolListPartnersPort;
  inventoryPort?: SchoolListInventoryPort;
  pricingPort?: SchoolListPricingPort;
}
