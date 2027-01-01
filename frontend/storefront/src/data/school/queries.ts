import 'server-only';
/**
 * School Data Layer (Storefront)
 *
 * The directory reads Partner Schools and their published School Supply Lists.
 * A list itself is opened live by its public code and is never cached here.
 * Filter options are cached; search and the profile are not, because they embed
 * list status (publish/archive/replace) that must show immediately.
 */
import { cacheTag, cacheLife } from 'next/cache';
import {
  createSchoolDirectory,
  createSchoolSupplyListReader,
  type SchoolSearchParams,
} from '@findeg/school-lists';
import { schoolListPorts } from './ports';

/**
 * Search the Partner School directory. Uncached: rows carry published-list counts.
 */
export async function searchSchools(params: SchoolSearchParams) {
  return createSchoolDirectory({ partnersPort: schoolListPorts.partnersPort }).searchSchools(
    params,
  );
}

/**
 * Get filter options for the directory.
 */
export async function getSchoolFilterOptions() {
  'use cache';
  cacheTag('school-filters');
  cacheLife('hours');

  return createSchoolDirectory({ partnersPort: schoolListPorts.partnersPort }).getFilterOptions();
}

/**
 * Get a Partner School profile by its code, with its published lists. Uncached.
 */
export async function getSchoolProfile(code: string) {
  return createSchoolDirectory({ partnersPort: schoolListPorts.partnersPort }).getByCode(code);
}

/**
 * Read a School Supply List by public code. Live/uncached.
 */
export async function getSchoolSupplyListByPublicCode(publicCode: string) {
  const result = await createSchoolSupplyListReader(schoolListPorts).getByPublicCode(publicCode);
  if (!result.success) {
    if (result.error === 'not-found') return null;
    throw new Error(result.error);
  }
  return result.data;
}
