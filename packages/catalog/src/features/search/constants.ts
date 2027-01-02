export const SEARCH_NAME_SEPARATOR = ' | ';
export const DEFAULT_SEARCH_LIMIT = 20;
export const SUGGEST_PRODUCT_LIMIT = 5;
export const SUGGEST_CATEGORY_LIMIT = 3;
export const MAX_SEARCH_LOG_QUERY_LENGTH = 255;
export const SEARCH_REBUILD_BATCH_SIZE = 200;

export const SEARCH_RANK = {
  EXACT_SKU: 1,
  EXACT_NAME: 2,
  ALL_TOKENS_IN_NAME: 3,
  ALL_TOKENS_IN_TEXT: 4,
} as const;
