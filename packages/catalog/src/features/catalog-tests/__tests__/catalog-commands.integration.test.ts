import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attributes,
  categories,
  products,
  productVariants,
  variantAttributes,
} from '@findeg/db/schema/catalog';
import { auditLog, outbox } from '@findeg/db/schema/platform';
import {
  CATALOG_CHANGED_KIND,
  CATALOG_ERROR_CODES,
  bulkActivateProducts,
  catalogChangedId,
  createBrand,
  createCategory,
  createProduct,
  deactivateVariant,
  deleteProduct,
  generateVariants,
  setProductStatus,
  updateBrand,
  updateCategory,
  updateProduct,
} from '@findeg/catalog';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres/index';

describe('Catalog commands & activation locks on real Postgres', () => {
  let testDb: TestDatabase;
  let seq = 0;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => testDb.close());

  beforeEach(async () => {
    await testDb.db.delete(products).where(like(products.slug, 'cmd-int-prod-%'));
    await testDb.db.delete(categories).where(like(categories.slug, 'cmd-int-cat-%'));
    await testDb.db.delete(outbox).where(like(outbox.id, 'catalog.changed:%:cmd-int-%'));
    await testDb.db.delete(auditLog).where(eq(auditLog.adminUserId, 42));
  });

  async function seedCategory(isActive = true) {
    seq += 1;
    const [row] = await testDb.db
      .insert(categories)
      .values({
        slug: `cmd-int-cat-${String(seq)}`,
        localizedName: { en: `Cat ${String(seq)}`, ar: `فئة ${String(seq)}` },
        localizedDescription: { en: `Desc ${String(seq)}`, ar: `وصف ${String(seq)}` },
        isActive,
      })
      .returning();
    return row;
  }

  function nextActor() {
    seq += 1;
    return { userId: 42, eventKey: `cmd-int-${String(seq)}` };
  }

  it('enforces activation gate across create, update, and bulkActivate on real Postgres', async () => {
    const activeCat = await seedCategory(true);
    const inactiveCat = await seedCategory(false);

    // Missing AR name & missing taxCategory
    const badCreate = await createProduct(
      nextActor(),
      {
        localizedName: { en: 'Incomplete' },
        localizedDescription: { en: 'Desc', ar: 'وصف' },
        slug: `cmd-int-prod-bad-${String(++seq)}`,
        taxCategory: null,
        categoryId: activeCat.id,
        isActive: true,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: `CMD-INT-BAD-${String(seq)}`,
            localizedLabel: { en: 'Default', ar: 'افتراضي' },
            isDefault: true,
            isActive: true,
            basePrice: 10,
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(badCreate.ok).toBe(false);
    if (!badCreate.ok) {
      expect(badCreate.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);
    }

    // Create draft product under inactive category -> succeeds as draft
    const draftSlug = `cmd-int-prod-draft-${String(++seq)}`;
    const draftSku = `CMD-INT-DRAFT-${String(seq)}`;
    const draftRes = await createProduct(
      nextActor(),
      {
        localizedName: { en: 'Draft Pen', ar: 'قلم مسودة' },
        localizedDescription: { en: 'Desc', ar: 'وصف' },
        slug: draftSlug,
        taxCategory: 'standard',
        categoryId: inactiveCat.id,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: draftSku,
            localizedLabel: { en: 'Default', ar: 'افتراضي' },
            isDefault: true,
            isActive: true,
            basePrice: 15,
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(draftRes.ok).toBe(true);
    if (!draftRes.ok) return;

    // Bulk activate fails because category is inactive
    const blockedBulk = await bulkActivateProducts(nextActor(), [draftRes.data.productId], {
      executor: testDb.db,
    });
    expect(blockedBulk.ok).toBe(false);
    if (!blockedBulk.ok) {
      expect(blockedBulk.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);
    }

    // Category activation gate also refuses missing AR/EN
    const badCat = await createCategory(
      nextActor(),
      {
        slug: `cmd-int-cat-bad-${String(++seq)}`,
        localizedName: { en: 'Only EN' },
        isActive: true,
      },
      { executor: testDb.db },
    );
    expect(badCat.ok).toBe(false);
    if (!badCat.ok) {
      expect(badCat.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);
    }
  });

  it('sets first_activated_at once, enforces post-activation locks, and rejects chained packs', async () => {
    const activeCat = await seedCategory(true);
    const t1 = new Date('2027-01-01T10:00:00.000Z');
    const t2 = new Date('2027-01-02T10:00:00.000Z');
    const slug = `cmd-int-prod-act-${String(++seq)}`;
    const baseSku = `CMD-INT-BASE-${String(seq)}`;
    const packSku = `CMD-INT-PACK-${String(seq)}`;

    const created = await createProduct(
      nextActor(),
      {
        localizedName: { en: 'Active Pen', ar: 'قلم نشط' },
        localizedDescription: { en: 'Smooth', ar: 'سلس' },
        slug,
        taxCategory: 'standard',
        categoryId: activeCat.id,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: baseSku,
            localizedLabel: { en: 'Single', ar: 'مفرد' },
            isDefault: true,
            isActive: true,
            basePrice: 10,
          },
        ],
      },
      { executor: testDb.db, now: t1 },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const productId = created.data.productId;

    // Activate at t1 -> stamps first_activated_at = t1
    const act1 = await setProductStatus(
      nextActor(),
      { id: productId, isActive: true },
      { executor: testDb.db, now: t1 },
    );
    expect(act1.ok).toBe(true);

    const [pAfterAct] = await testDb.db.select().from(products).where(eq(products.id, productId));
    const [baseVar] = await testDb.db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId));
    expect(pAfterAct.firstActivatedAt?.toISOString()).toBe(t1.toISOString());
    expect(baseVar.firstActivatedAt?.toISOString()).toBe(t1.toISOString());

    // Deactivate & re-activate at t2 -> first_activated_at remains t1
    await setProductStatus(
      nextActor(),
      { id: productId, isActive: false },
      { executor: testDb.db, now: t2 },
    );
    await setProductStatus(
      nextActor(),
      { id: productId, isActive: true },
      { executor: testDb.db, now: t2 },
    );
    const [pAfterReact] = await testDb.db.select().from(products).where(eq(products.id, productId));
    expect(pAfterReact.firstActivatedAt?.toISOString()).toBe(t1.toISOString());

    // Post-activation locks: SKU change and hard delete are refused
    const skuChange = await updateProduct(
      nextActor(),
      productId,
      { variants: [{ id: baseVar.id, sku: `${baseSku}-NEW` }] },
      { executor: testDb.db, now: t2 },
    );
    expect(skuChange.ok).toBe(false);
    if (!skuChange.ok) {
      expect(skuChange.error.code).toBe(CATALOG_ERROR_CODES.FIELD_LOCKED_AFTER_ACTIVATION);
    }

    const hardDel = await deleteProduct(nextActor(), productId, { executor: testDb.db, now: t2 });
    expect(hardDel.ok).toBe(false);
    if (!hardDel.ok) {
      expect(hardDel.error.code).toBe(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED);
    }

    // Add a valid pack variant, then refuse a chained pack pointing to that pack
    const addPack = await updateProduct(
      nextActor(),
      productId,
      {
        variants: [
          {
            sku: packSku,
            localizedLabel: { en: 'Box of 6', ar: 'علبة 6' },
            isDefault: false,
            isActive: true,
            baseVariantId: baseVar.id,
            baseUnitQuantity: 6,
            basePrice: 55,
            attributes: [{ attributeKey: 'pack', value: 'box-6' }],
          },
        ],
      },
      { executor: testDb.db, now: t2 },
    );
    expect(addPack.ok).toBe(true);

    const [packVar] = await testDb.db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.productId, productId), eq(productVariants.sku, packSku)));

    const chainedPack = await updateProduct(
      nextActor(),
      productId,
      {
        variants: [
          {
            sku: `${packSku}-CHAIN`,
            localizedLabel: { en: 'Carton', ar: 'كرتونة' },
            isDefault: false,
            isActive: true,
            baseVariantId: packVar.id,
            baseUnitQuantity: 2,
            basePrice: 100,
          },
        ],
      },
      { executor: testDb.db, now: t2 },
    );
    expect(chainedPack.ok).toBe(false);
    if (!chainedPack.ok) {
      expect(chainedPack.error.code).toBe(CATALOG_ERROR_CODES.PACK_LINK_INVALID);
    }
  });

  it('enforces pre-activation stock history guard and emits transactional audit + catalog.changed v1', async () => {
    const activeCat = await seedCategory(true);
    const createdActor = nextActor();
    const created = await createProduct(
      createdActor,
      {
        localizedName: { en: 'Draft Eraser', ar: 'ممحاة مسودة' },
        localizedDescription: { en: 'Clean', ar: 'نظيفة' },
        slug: `cmd-int-prod-hist-${String(++seq)}`,
        taxCategory: 'standard',
        categoryId: activeCat.id,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: `CMD-INT-ERASE-${String(seq)}`,
            localizedLabel: { en: 'Default', ar: 'افتراضي' },
            isDefault: true,
            isActive: true,
            basePrice: 5,
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const productId = created.data.productId;

    // Verify audit_log and catalog.changed v1 outbox row were written in the same tx
    const outboxId = catalogChangedId('products', createdActor.eventKey);
    const [outboxRow] = await testDb.db.select().from(outbox).where(eq(outbox.id, outboxId));
    expect(outboxRow.kind).toBe(CATALOG_CHANGED_KIND);
    expect(outboxRow.payload).toEqual({ scope: 'products', productIds: [productId] });

    const auditRows = await testDb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'product'), eq(auditLog.entityId, String(productId))));
    expect(auditRows.length).toBe(1);

    const [variantRow] = await testDb.db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId));

    // Pre-activation with stock history -> refuse relink and hard delete
    const relinkRefused = await updateProduct(
      nextActor(),
      productId,
      { variants: [{ id: variantRow.id, baseVariantId: 999999, baseUnitQuantity: 6 }] },
      { executor: testDb.db, variantIdsWithStockHistory: new Set([variantRow.id]) },
    );
    expect(relinkRefused.ok).toBe(false);
    if (!relinkRefused.ok) {
      expect(relinkRefused.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);
    }

    const delRefused = await deleteProduct(nextActor(), productId, {
      executor: testDb.db,
      variantIdsWithStockHistory: new Set([variantRow.id]),
    });
    expect(delRefused.ok).toBe(false);
    if (!delRefused.ok) {
      expect(delRefused.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);
    }

    // Pre-activation without stock history -> calls beforeDeleteVariants and hard deletes
    const beforeDeleteVariants = vi.fn(() => Promise.resolve(undefined));
    const delAllowed = await deleteProduct(nextActor(), productId, {
      executor: testDb.db,
      variantIdsWithStockHistory: new Set(),
      beforeDeleteVariants,
    });
    expect(delAllowed).toEqual({ ok: true, data: { productId } });
    expect(beforeDeleteVariants).toHaveBeenCalledWith(expect.anything(), [variantRow.id]);

    const remaining = await testDb.db
      .select()
      .from(products)
      .where(inArray(products.id, [productId]));
    expect(remaining).toHaveLength(0);
  });

  it('refreshes search_name and search_text transactionally when product, brand, or category changes', async () => {
    const catResult = await createCategory(
      nextActor(),
      {
        slug: `cmd-int-search-cat-${String(++seq)}`,
        localizedName: { en: 'Writing Tools', ar: 'أدوات الكتابة' },
        isActive: true,
      },
      { executor: testDb.db },
    );
    expect(catResult.ok).toBe(true);
    if (!catResult.ok) return;
    const cat = catResult.data;

    const brandResult = await createBrand(
      nextActor(),
      {
        slug: `cmd-int-search-brand-${String(++seq)}`,
        nameEn: 'AlphaBrand',
        nameAr: 'الفا',
        descriptionEn: '',
        descriptionAr: '',
        isActive: true,
      },
      { executor: testDb.db },
    );
    expect(brandResult.ok).toBe(true);
    if (!brandResult.ok) return;
    const brand = brandResult.data;

    const sku = `CMD-SRCH-${String(++seq)}`;
    const prodResult = await createProduct(
      nextActor(),
      {
        localizedName: { en: 'Gel Roller', ar: 'قلم جل' },
        localizedDescription: { en: 'Smooth ink', ar: 'حبر ناعم' },
        slug: `cmd-int-search-prod-${String(seq)}`,
        taxCategory: 'standard',
        categoryId: cat.id,
        brandId: brand.id,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku,
            localizedLabel: { en: 'Blue', ar: 'أزرق' },
            isDefault: true,
            isActive: true,
            basePrice: 12,
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(prodResult.ok).toBe(true);
    if (!prodResult.ok) return;
    const productId = prodResult.data.productId;

    const [afterCreate] = await testDb.db
      .select({ searchName: products.searchName, searchText: products.searchText })
      .from(products)
      .where(eq(products.id, productId));
    expect(afterCreate.searchName).toContain('gel roller');
    expect(afterCreate.searchText).toContain(sku.toLowerCase());
    expect(afterCreate.searchText).toContain('alphabrand');
    expect(afterCreate.searchText).toContain('writing tools');

    await updateProduct(
      nextActor(),
      productId,
      { localizedName: { en: 'Fineliner Pro', ar: 'قلم تحديد' } },
      { executor: testDb.db },
    );
    const [afterProdUpdate] = await testDb.db
      .select({ searchName: products.searchName })
      .from(products)
      .where(eq(products.id, productId));
    expect(afterProdUpdate.searchName).toContain('fineliner pro');

    await updateBrand(nextActor(), brand.id, { nameEn: 'BetaBrand' }, { executor: testDb.db });
    const [afterBrandUpdate] = await testDb.db
      .select({ searchText: products.searchText })
      .from(products)
      .where(eq(products.id, productId));
    expect(afterBrandUpdate.searchText).toContain('betabrand');

    await updateCategory(
      nextActor(),
      cat.id,
      { localizedName: { en: 'Fine Stationery', ar: 'قرطاسية فاخرة' } },
      { executor: testDb.db },
    );
    const [afterCatUpdate] = await testDb.db
      .select({ searchText: products.searchText })
      .from(products)
      .where(eq(products.id, productId));
    expect(afterCatUpdate.searchText).toContain('fine stationery');
  });

  it('populates value_number for numeric attributes, rejects non-numeric values, enforces in-tx pack-relink stock-history guard, refreshes search on generateVariants, and deactivates variants safely', async () => {
    const attrKey = `cmd_int_tip_mm_${String(++seq)}`;
    const [numAttr] = await testDb.db
      .insert(attributes)
      .values({
        key: attrKey,
        dataType: 'number',
        unit: 'mm',
        localizedLabel: { en: 'Tip Size', ar: 'حجم السن' },
        isFilterable: true,
        isActive: true,
      })
      .returning();

    const prodResult = await createProduct(
      nextActor(),
      {
        localizedName: { en: 'Numeric Test Pen', ar: 'قلم رقمي' },
        slug: `cmd-int-num-${String(seq)}`,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: `CMD-NUM-${String(seq)}`,
            localizedLabel: { en: '0.5mm', ar: '0.5 مم' },
            isDefault: true,
            isActive: true,
            basePrice: 10,
            attributes: [{ attributeKey: attrKey, value: '0.5' }],
          },
          {
            sku: `CMD-NUM2-${String(seq)}`,
            localizedLabel: { en: '0.7mm', ar: '0.7 مم' },
            isDefault: false,
            isActive: true,
            basePrice: 12,
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(prodResult.ok).toBe(true);
    if (!prodResult.ok) return;
    const productId = prodResult.data.productId;

    const productVars = await testDb.db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(productVariants.id);
    const [firstVar, secondVar] = productVars;

    const [createdAttr] = await testDb.db
      .select()
      .from(variantAttributes)
      .where(
        and(
          eq(variantAttributes.variantId, firstVar.id),
          eq(variantAttributes.attributeId, numAttr.id),
        ),
      );
    expect(createdAttr.valueText).toBe('0.5');
    expect(Number(createdAttr.valueNumber)).toBe(0.5);

    // Non-numeric attribute update fails validation cleanly.
    const badAttrUpdate = await updateProduct(
      nextActor(),
      productId,
      {
        variants: [
          {
            id: firstVar.id,
            attributes: [{ attributeKey: attrKey, value: 'abc' }],
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(badAttrUpdate.ok).toBe(false);
    if (!badAttrUpdate.ok) {
      expect(badAttrUpdate.error.code).toBe(CATALOG_ERROR_CODES.VALIDATION_FAILED);
    }

    // Valid attribute update refreshes value_number.
    const goodAttrUpdate = await updateProduct(
      nextActor(),
      productId,
      {
        variants: [
          {
            id: firstVar.id,
            attributes: [{ attributeKey: attrKey, value: '1.0' }],
          },
        ],
      },
      { executor: testDb.db },
    );
    expect(goodAttrUpdate.ok).toBe(true);
    const [updatedAttr] = await testDb.db
      .select()
      .from(variantAttributes)
      .where(
        and(
          eq(variantAttributes.variantId, firstVar.id),
          eq(variantAttributes.attributeId, numAttr.id),
        ),
      );
    expect(Number(updatedAttr.valueNumber)).toBe(1);

    // In-tx resolveVariantIdsWithStockHistory blocks unactivated pack-relink atomically.
    const resolveSpy = vi.fn(() => Promise.resolve(new Set([secondVar.id])));
    const relinkBlocked = await updateProduct(
      nextActor(),
      productId,
      {
        variants: [{ id: secondVar.id, baseVariantId: firstVar.id, baseUnitQuantity: 3 }],
      },
      { executor: testDb.db, resolveVariantIdsWithStockHistory: resolveSpy },
    );
    expect(resolveSpy).toHaveBeenCalledWith(expect.anything(), [secondVar.id]);
    expect(relinkBlocked.ok).toBe(false);
    if (!relinkBlocked.ok) {
      expect(relinkBlocked.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);
    }

    // generateVariants refreshes search_text with generated SKUs.
    const genResult = await generateVariants(
      nextActor(),
      {
        productId,
        dimensions: [
          {
            attributeKey: 'gen_color',
            label: { en: 'Color', ar: 'اللون' },
            isVariantDefining: true,
            options: [`crimson-${String(seq)}`],
          },
        ],
        defaults: {
          basePrice: 15,
          isDefault: false,
          localizedLabel: { en: 'Crimson', ar: 'قرمزي' },
        },
      },
      { executor: testDb.db },
    );
    expect(genResult.ok).toBe(true);
    if (genResult.ok) {
      const [genVar] = await testDb.db
        .select({ sku: productVariants.sku })
        .from(productVariants)
        .where(eq(productVariants.id, genResult.data.variantIds[0]));
      const [prodAfterGen] = await testDb.db
        .select({ searchText: products.searchText })
        .from(products)
        .where(eq(products.id, productId));
      expect(prodAfterGen.searchText).toContain(genVar.sku.toLowerCase());
    }

    // deactivateVariant acquires locks in product->variant order and deactivates cleanly.
    const deactResult = await deactivateVariant(nextActor(), secondVar.id, {
      executor: testDb.db,
    });
    expect(deactResult).toEqual({ ok: true, data: { variantId: secondVar.id, productId } });
  });
});
