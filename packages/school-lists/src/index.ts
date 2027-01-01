/**
 * School Supply Lists bounded context (`@findeg/school-lists`).
 *
 * Uses explicit named exports only (no wildcard `export *`) and stays connection-free on import.
 */
export { eligibleVariants, toCandidateVariant, toEligibilityItem } from './features/eligibility';
export type {
  EligibilityCandidate,
  EligibilityItem,
  ItemSpecification,
} from './features/eligibility';

export { canReadSupplyLists, canWriteSupplyLists } from './features/permissions';
export { SchoolDirectory } from './features/directory';
export { SchoolSupplyListReader } from './features/reader';
export { SchoolSupplyListService } from './features/lifecycle';
export { AdminSchoolSupplyListService } from './features/administration';
export {
  createAdminSchoolSupplyListService,
  createSchoolDirectory,
  createSchoolSupplyListReader,
  createSchoolSupplyListService,
} from './features/factory';

export {
  archiveSupplyList,
  countPublishedListsByPartnerIds,
  deleteSupplyListItem,
  getPartnerSchoolFilterOptions,
  getPartnerSchoolProfile,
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
  listPartnerSchoolProfiles,
  listSchoolSupplyListRows,
  listSupplyListsForPartner,
  lockSupplyList,
  publishSupplyList,
  snapshotSupplyListItem,
  updateSupplyListDraft,
  updateSupplyListItem,
  upsertPartnerSchoolProfile,
} from './features/school-list-queries';
export type {
  PartnerSchoolDirectoryFilters,
  PartnerSchoolFilterOptionsRow,
  PartnerSchoolProfileRow,
  SchoolSupplyListCountedRow,
  SupplyListDraftInput,
  SupplyListDraftPatch,
  UpsertPartnerSchoolProfileRow,
} from './features/school-list-queries';

export type {
  CreateSupplyListDraftInput,
  IAdminSchoolSupplyListService,
  ISchoolDirectory,
  ISchoolSupplyListReader,
  ISchoolSupplyListService,
  ListCheckoutError,
  ListCheckoutLine,
  ListCheckoutRequest,
  ListOfferInput,
  PublicSupplyList,
  PublicSupplyListEligibleVariant,
  PublicSupplyListItem,
  PublicSupplyListOffer,
  PublicSupplyListResult,
  PublicSupplyListStatus,
  PublicSupplyListVariant,
  PublishedSupplyList,
  SchoolFilterOptions,
  SchoolListInventoryPort,
  SchoolListOfferRow,
  SchoolListOfferTerms,
  SchoolListPartnerOption,
  SchoolListPartnersPort,
  SchoolListPartnerSummary,
  SchoolListPricingPort,
  SchoolListStockFacts,
  SchoolProfile,
  SchoolProfileList,
  SchoolSearchParams,
  SchoolSearchResult,
  SchoolSupplyList,
  SchoolSupplyListDependencies,
  SchoolSupplyListDatabase,
  SchoolSupplyListExecutor,
  SchoolSupplyListIndexFilters,
  SchoolSupplyListIndexRow,
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
  SpecificationOption,
  SpecificationVariantCandidate,
  SupplyListError,
  SupplyListItemInput,
  SupplyListResult,
  SupplyListStaffActor,
  UpdateSupplyListDraftInput,
} from './types';
