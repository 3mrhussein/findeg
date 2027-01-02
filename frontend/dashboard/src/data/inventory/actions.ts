'use server';

import { updateTag } from 'next/cache';
import { createAuditLogService } from '@findeg/backend/features/audit';
import { getVariantsByIds } from '@findeg/catalog';
import { err, ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { createAdminInventoryService } from '@findeg/inventory';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const UPDATE_STOCK_SCHEMA = z.object({
  variantId: z.number().int().positive(),
  quantity: z.number().int().min(0),
});

const BULK_UPDATE_STOCK_SCHEMA = z.object({
  updates: z.array(
    z.object({
      variantId: z.number().int().positive(),
      quantity: z.number().int().min(0),
      lowStockThreshold: z.number().int().min(0).optional(),
    }),
  ),
});

export const updateStock = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_INVENTORY_WRITE },
  input: UPDATE_STOCK_SCHEMA,
  handler: async ({ input, actor }) => {
    const existing = (await getVariantsByIds([input.variantId])).at(0);
    if (!existing) {
      return err('INVENTORY_VARIANT_NOT_FOUND', { variantId: input.variantId });
    }
    const inventory = createAdminInventoryService(createAuditLogService());
    await inventory.updateStock(
      { variantId: input.variantId, quantity: input.quantity },
      { userId: actor.userId },
    );
    updateTag('inventory');
    updateTag('products');
    return ok({ variantId: input.variantId, quantity: input.quantity });
  },
});

export const bulkUpdateStock = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_INVENTORY_WRITE },
  input: BULK_UPDATE_STOCK_SCHEMA,
  handler: async ({ input, actor }) => {
    const inventory = createAdminInventoryService(createAuditLogService());
    await inventory.bulkUpdateStock(input.updates, { userId: actor.userId });
    updateTag('inventory');
    updateTag('products');
    return ok({ count: input.updates.length });
  },
});
