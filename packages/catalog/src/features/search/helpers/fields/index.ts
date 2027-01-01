import { normalizeSearchText, type BilingualText } from '@findeg/domain';
import { SEARCH_NAME_SEPARATOR } from '../../constants';
import type { ProductSearchFields, ProductSearchFieldsInput } from '../../types';

/**
 * Escapes LIKE metacharacters (`\`, `%`, `_`) so user tokens match literally.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function collectNormalized(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!raw) continue;
    const normalized = normalizeSearchText(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function localizedParts(map: BilingualText | null | undefined): (string | null | undefined)[] {
  if (!map) return [];
  return [map.en, map.ar];
}

/**
 * Builds normalized `searchName` (AR + EN names) and `searchText` (names, descriptions, SKUs,
 * brand, category, and variant labels) using the single `@findeg/domain` 7-rule normalizer.
 */
export function buildProductSearchFields(input: ProductSearchFieldsInput): ProductSearchFields {
  const nameParts = collectNormalized(localizedParts(input.localizedName));
  const textParts = collectNormalized([
    ...localizedParts(input.localizedName),
    ...localizedParts(input.localizedDescription),
    ...localizedParts(input.localizedLongDescription),
    ...(input.skus ?? []),
    ...localizedParts(input.brandName),
    ...localizedParts(input.categoryName),
    ...(input.variantLabels ?? []).flatMap((label) => localizedParts(label)),
  ]);

  return {
    searchName: nameParts.join(SEARCH_NAME_SEPARATOR),
    searchText: textParts.join(' '),
  };
}
