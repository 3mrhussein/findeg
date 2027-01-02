import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  brands,
  categories,
  products,
  productVariants,
  searchLogs as searchLogsTable,
} from '@findeg/db/schema/catalog';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres/index';
import {
  buildProductSearchFields,
  createPostgresSearchPort,
  logCatalogSearch,
  rebuildSearchIndex,
  refreshSearchForBrand,
  refreshSearchForCategory,
  refreshSearchForProduct,
} from '../index';

interface FixtureCase {
  id: string;
  query: string;
  productText: string;
}

const FIXTURES_646: readonly FixtureCase[] = [
  { id: 'A1', query: 'اقلام', productText: 'أقلام رصاص HB' },
  { id: 'A2', query: 'أقلام', productText: 'اقلام تلوين 12' },
  { id: 'A3', query: 'إسفنج', productText: 'اسفنج تنظيف' },
  { id: 'A4', query: 'أدوات', productText: 'ادوات مكتبية' },
  { id: 'A5', query: 'أوراق', productText: 'اوراق A4' },
  { id: 'A6', query: 'آلة', productText: 'آلة حاسبة علمية' },
  { id: 'T1', query: 'مسطره', productText: 'مسطرة 30 سم' },
  { id: 'T2', query: 'مفكرة', productText: 'مفكره A5' },
  { id: 'T3', query: 'حقيبه', productText: 'حقيبة مدرسية' },
  { id: 'T4', query: 'ورقه', productText: 'ورقة تصوير A4' },
  { id: 'T5', query: 'كراسه', productText: 'كراسة رسم' },
  { id: 'Y1', query: 'مدرسى', productText: 'قلم مدرسي' },
  { id: 'Y2', query: 'ملونى', productText: 'أقلام ملوني' },
  { id: 'Y3', query: 'ميزر', productText: 'مئزر مدرسي' },
  { id: 'Y4', query: 'موشر', productText: 'مؤشر ليزر' },
  { id: 'D1', query: 'قَلَم', productText: 'قلم أزرق' },
  { id: 'D2', query: 'قلم', productText: 'قَلَم رصاص' },
  { id: 'D3', query: 'كِتَاب', productText: 'كتاب تمارين' },
  { id: 'D4', query: 'مُلَوَّن', productText: 'قلم ملون' },
  { id: 'D5', query: 'مـسطرة', productText: 'مسطرة 30 سم' },
  { id: 'N1', query: '٣٠ سم', productText: 'مسطرة 30 سم' },
  { id: 'N2', query: '30 سم', productText: 'مسطرة ٣٠ سم' },
  { id: 'N3', query: '2026', productText: 'دفتر ٢٠٢٦' },
  { id: 'N4', query: '۳۰', productText: 'مسطرة 30 سم' },
  { id: 'N5', query: 'A4-٥٠', productText: 'ورق a4-50' },
  { id: 'M1', query: 'قلم pilot', productText: 'قلم Pilot G2' },
  { id: 'M2', query: 'pilot قلم', productText: 'قلم Pilot G2' },
  { id: 'M3', query: 'PILOT', productText: 'pilot g2 قلم' },
  { id: 'M4', query: 'ورق A4', productText: 'ورق A4 طباعة' },
  { id: 'M5', query: 'الة حاسبة', productText: 'آلة حاسبة علمية' },
];

describe('Arabic/English SearchPort on PostgreSQL 16 (#709, #646)', () => {
  let testDb: TestDatabase;
  let seq = 0;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => {
    await testDb.db.delete(searchLogsTable).where(like(searchLogsTable.query, 's709-%'));
    await testDb.db.delete(products).where(like(products.slug, 's709-product-%'));
    await testDb.db.delete(categories).where(like(categories.slug, 's709-cat-%'));
    await testDb.db.delete(brands).where(like(brands.slug, 's709-brand-%'));
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(searchLogsTable).where(like(searchLogsTable.query, 's709-%'));
    await testDb.db.delete(products).where(like(products.slug, 's709-product-%'));
    await testDb.db.delete(categories).where(like(categories.slug, 's709-cat-%'));
    await testDb.db.delete(brands).where(like(brands.slug, 's709-brand-%'));
  });

  async function seedProduct(input: {
    nameEn: string;
    nameAr: string;
    descEn?: string;
    descAr?: string;
    sku?: string;
    brandId?: number;
    categoryId?: number;
    isActive?: boolean;
    populateSearch?: boolean;
  }) {
    seq += 1;
    const skuValue = input.sku ?? `S709-SKU-${String(seq)}`;
    const localizedName = { en: input.nameEn, ar: input.nameAr };
    const localizedDescription = {
      en: input.descEn ?? 'desc',
      ar: input.descAr ?? 'وصف',
    };
    const fields =
      input.populateSearch === false
        ? { searchName: '', searchText: '' }
        : buildProductSearchFields({ localizedName, localizedDescription, skus: [skuValue] });

    const [created] = await testDb.db
      .insert(products)
      .values({
        slug: `s709-product-${String(seq)}`,
        localizedName,
        localizedDescription,
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        searchName: fields.searchName,
        searchText: fields.searchText,
        brandId: input.brandId,
        categoryId: input.categoryId,
        isActive: input.isActive ?? true,
      })
      .returning();

    await testDb.db.insert(productVariants).values({
      productId: created.id,
      variantKey: 'default',
      sku: skuValue,
      basePrice: '10.00',
      isDefault: true,
    });

    return created;
  }

  it('passes all 30 #646 Arabic/English search fixtures live against PostgreSQL 16', async () => {
    const port = createPostgresSearchPort({ executor: testDb.db });
    const fixtureIds = new Map<string, number>();

    for (const fixture of FIXTURES_646) {
      const marker = `S709FX${fixture.id}`;
      const row = await seedProduct({
        nameEn: `${fixture.productText} ${marker}`,
        nameAr: `${fixture.productText} ${marker}`,
      });
      fixtureIds.set(fixture.id, row.id);
    }

    for (const fixture of FIXTURES_646) {
      const expectedId = fixtureIds.get(fixture.id);
      const result = await port.search({
        query: fixture.query,
        locale: 'ar',
        limit: 100,
      });
      const matchedIds = result.hits.map((hit) => hit.productId);
      expect(
        matchedIds,
        `${fixture.id}: query "${fixture.query}" -> "${fixture.productText}"`,
      ).toContain(expectedId);
    }
  });

  it('enforces negative cases: آلة does not match ه-only products, token-AND rejects partial hits, LIKE wildcards are escaped', async () => {
    const port = createPostgresSearchPort({ executor: testDb.db });

    const calculator = await seedProduct({
      nameEn: 'Scientific Calculator S709NEG',
      nameAr: 'آلة حاسبة علمية S709NEG',
    });
    const notebook = await seedProduct({
      nameEn: 'Notebook S709NEG',
      nameAr: 'مفكرة A5 S709NEG',
    });
    const ruler = await seedProduct({
      nameEn: 'Ruler S709NEG',
      nameAr: 'مسطرة 30 سم S709NEG',
    });
    const pilotPen = await seedProduct({
      nameEn: 'Pilot G2 Pen S709NEG',
      nameAr: 'قلم Pilot G2 S709NEG',
    });

    const aleResult = await port.search({ query: 'آلة S709NEG', locale: 'ar' });
    expect(aleResult.hits.map((hit) => hit.productId)).toEqual([calculator.id]);
    expect(aleResult.hits.map((hit) => hit.productId)).not.toContain(notebook.id);
    expect(aleResult.hits.map((hit) => hit.productId)).not.toContain(ruler.id);

    const missingTokenResult = await port.search({ query: 'pilot رصاص S709NEG', locale: 'ar' });
    expect(missingTokenResult).toEqual({ hits: [], total: 0 });
    expect(missingTokenResult.hits.map((hit) => hit.productId)).not.toContain(pilotPen.id);

    const wildcardResult = await port.search({ query: '%_%\\', locale: 'en' });
    expect(wildcardResult).toEqual({ hits: [], total: 0 });

    const typoResult = await port.search({ query: 'calculatro S709NEG', locale: 'en' });
    expect(typoResult).toEqual({ hits: [], total: 0 });
  });

  it('ranks strictly: exact SKU > exact name > all tokens in search_name > all tokens in search_text > product id', async () => {
    const port = createPostgresSearchPort({ executor: testDb.db });
    const term = 'ZORBLIX709';

    // Insert in reverse rank order to prove id ascending never masks rank priority.
    const inTextFirst = await seedProduct({
      nameEn: 'Plain Desk Item A',
      nameAr: 'غرض مكتبي أ',
      descEn: `Includes ${term} coating`,
      descAr: `يشمل ${term}`,
    });
    const inTextSecond = await seedProduct({
      nameEn: 'Plain Desk Item B',
      nameAr: 'غرض مكتبي ب',
      descEn: `Also has ${term} coating`,
      descAr: `يشمل ${term}`,
    });
    const allInName = await seedProduct({
      nameEn: `Premium ${term} Notebook`,
      nameAr: `دفتر ${term} فاخر`,
    });
    const exactBilingualName = await seedProduct({
      nameEn: term,
      nameAr: 'اسم بديل',
    });
    const exactSku = await seedProduct({
      nameEn: 'Unrelated Label',
      nameAr: 'منتج مختلف',
      sku: term.toUpperCase(),
    });

    const result = await port.search({ query: term.toLowerCase(), locale: 'en' });

    expect(result.total).toBe(5);
    expect(result.hits).toEqual([
      { productId: exactSku.id, rank: 1 },
      { productId: exactBilingualName.id, rank: 2 },
      { productId: allInName.id, rank: 3 },
      { productId: inTextFirst.id, rank: 4 },
      { productId: inTextSecond.id, rank: 4 },
    ]);
  });

  it('refreshes search columns for product, brand, category tree, and full rebuild', async () => {
    const port = createPostgresSearchPort({ executor: testDb.db });

    const [brand] = await testDb.db
      .insert(brands)
      .values({ slug: 's709-brand-alpha', localizedName: { en: 'OldBrand709', ar: 'براند قديم' } })
      .returning();
    const [parentCat] = await testDb.db
      .insert(categories)
      .values({ slug: 's709-cat-parent', localizedName: { en: 'OldCat709', ar: 'قسم قديم' } })
      .returning();
    await testDb.db
      .update(categories)
      .set({ path: `/${String(parentCat.id)}/` })
      .where(eq(categories.id, parentCat.id));
    const [childCat] = await testDb.db
      .insert(categories)
      .values({
        slug: 's709-cat-child',
        localizedName: { en: 'SubCat709', ar: 'فرع' },
        parentId: parentCat.id,
        path: `/${String(parentCat.id)}/tmp/`,
        depth: 1,
      })
      .returning();
    await testDb.db
      .update(categories)
      .set({ path: `/${String(parentCat.id)}/${String(childCat.id)}/` })
      .where(eq(categories.id, childCat.id));

    const prod = await seedProduct({
      nameEn: 'Widget S709REF',
      nameAr: 'أداة S709REF',
      brandId: brand.id,
      categoryId: childCat.id,
      populateSearch: false,
    });

    expect((await port.search({ query: 's709ref' })).total).toBe(0);
    await refreshSearchForProduct(prod.id, testDb.db);
    expect((await port.search({ query: 's709ref' })).hits.map((h) => h.productId)).toEqual([
      prod.id,
    ]);

    // Rename brand and refresh
    await testDb.db
      .update(brands)
      .set({ localizedName: { en: 'RenamedBrand709', ar: 'علامة جديدة' } })
      .where(eq(brands.id, brand.id));
    await refreshSearchForBrand(brand.id, testDb.db);
    expect((await port.search({ query: 'renamedbrand709' })).hits.map((h) => h.productId)).toEqual([
      prod.id,
    ]);

    // Rename child category and refresh from parent
    await testDb.db
      .update(categories)
      .set({ localizedName: { en: 'RenamedSubCat709', ar: 'فئة محدثة' } })
      .where(eq(categories.id, childCat.id));
    await refreshSearchForCategory(parentCat.id, testDb.db);
    expect((await port.search({ query: 'renamedsubcat709' })).hits.map((h) => h.productId)).toEqual(
      [prod.id],
    );

    // Clear search columns and verify rebuildSearchIndex restores them
    await testDb.db
      .update(products)
      .set({ searchName: '', searchText: '' })
      .where(eq(products.id, prod.id));
    expect((await port.search({ query: 's709ref' })).total).toBe(0);
    const rebuildSummary = await rebuildSearchIndex(testDb.db);
    expect(rebuildSummary.updatedCount).toBeGreaterThanOrEqual(1);
    expect((await port.search({ query: 's709ref' })).hits.map((h) => h.productId)).toEqual([
      prod.id,
    ]);
  });

  it('serves normalized suggestions and writes PII-free catalog.search_logs rows', async () => {
    const port = createPostgresSearchPort({ executor: testDb.db });

    const [cat] = await testDb.db
      .insert(categories)
      .values({ slug: 's709-cat-sug', localizedName: { en: 'S709SugCat', ar: 'مـسطرات' } })
      .returning();
    const prod = await seedProduct({
      nameEn: 'S709SugPen Set',
      nameAr: 'قَلَم S709SugPen',
      categoryId: cat.id,
    });
    await seedProduct({
      nameEn: 'S709SugPen Hidden',
      nameAr: 'قَلَم مخفي S709SugPen',
      isActive: false,
    });

    const suggestions = await port.suggest({ query: 's709sug', locale: 'en' });
    expect(suggestions.products.map((item) => item.id)).toEqual([prod.id]);
    expect(suggestions.categories.map((item) => item.id)).toEqual([cat.id]);

    const arSuggestions = await port.suggest({ query: 'مسطرات', locale: 'ar' });
    expect(arSuggestions.categories.map((item) => item.id)).toEqual([cat.id]);

    // Verify PII-free catalog.search_logs schema and writes
    const columnRows = await testDb.db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_schema = 'catalog' and table_name = 'search_logs'`,
    );
    const columns = columnRows.map((row) => row.column_name);
    expect(columns).not.toContain('user_id');
    expect(columns).not.toContain('session_id');
    expect(columns).toContain('query');
    expect(columns).toContain('locale');
    expect(columns).toContain('results_count');

    await logCatalogSearch(
      { query: 's709-pii-free-query', locale: 'ar', resultsCount: 2 },
      testDb.db,
    );
    const stored = await testDb.db
      .select()
      .from(searchLogsTable)
      .where(eq(searchLogsTable.query, 's709-pii-free-query'));
    expect(stored).toHaveLength(1);
    expect(stored.at(0)).toMatchObject({
      query: 's709-pii-free-query',
      locale: 'ar',
      resultsCount: 2,
    });
  });
});
