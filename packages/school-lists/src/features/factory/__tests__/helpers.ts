import { sql } from 'drizzle-orm';
import type { BusinessPartnerStatus } from '@findeg/domain';
import type {
  SchoolListInventoryPort,
  SchoolListOfferRow,
  SchoolListPartnersPort,
  SchoolListPartnerSummary,
  SchoolListPricingPort,
  SchoolSupplyListReadExecutor,
} from '../../../types';

type SqlExecutor = SchoolSupplyListReadExecutor & {
  execute: (query: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]>;
};

function asSqlExecutor(executor: SchoolSupplyListReadExecutor): SqlExecutor {
  return executor as unknown as SqlExecutor;
}

function toPartnerSummary(row: Record<string, unknown>): SchoolListPartnerSummary {
  return {
    id: Number(row.id),
    code: String(row.code),
    nameEn: String(row.name_en),
    nameAr: String(row.name_ar),
    status: String(row.status) as BusinessPartnerStatus,
  };
}

function toDateValue(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  throw new TypeError('Expected date-like column value');
}

function toOfferRow(row: Record<string, unknown>): SchoolListOfferRow {
  return {
    listId: Number(row.list_id),
    basisPoints: Number(row.basis_points),
    startsAt: toDateValue(row.starts_at),
    endsAt: row.ends_at === null || row.ends_at === undefined ? null : toDateValue(row.ends_at),
    updatedAt: toDateValue(row.updated_at),
  };
}

export function createTestSchoolListPorts(defaultDb?: SchoolSupplyListReadExecutor): {
  partnersPort: SchoolListPartnersPort;
  inventoryPort: SchoolListInventoryPort;
  pricingPort: SchoolListPricingPort;
} {
  const resolveExec = (executor?: SchoolSupplyListReadExecutor) => {
    const exec = executor ?? defaultDb;
    if (!exec) throw new Error('Test port requires an executor');
    return asSqlExecutor(exec);
  };

  const partnersPort: SchoolListPartnersPort = {
    async getByIds(executor, ids) {
      if (ids.length === 0) return [];
      const rows = await asSqlExecutor(executor).execute(
        sql`select id, code, name_en, name_ar, status from partners.business_partners where id in (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )}) order by id asc`,
      );
      return rows.map(toPartnerSummary);
    },
    async getByCode(executor, code) {
      const rows = await asSqlExecutor(executor).execute(
        sql`select id, code, name_en, name_ar, status from partners.business_partners where code = ${code} limit 1`,
      );
      const row = rows.at(0);
      return row ? toPartnerSummary(row) : undefined;
    },
    async lockForUpdate(tx, id) {
      const rows = await asSqlExecutor(tx).execute(
        sql`select id, code, name_en, name_ar, status from partners.business_partners where id = ${id} for update`,
      );
      const row = rows.at(0);
      return row ? toPartnerSummary(row) : undefined;
    },
  };

  const inventoryPort: SchoolListInventoryPort = {
    async getAvailableQuantitiesByVariantIds(variantIds, executor) {
      if (variantIds.length === 0) return new Map();
      const rows = await resolveExec(executor).execute(
        sql`select b.variant_id, coalesce(sum(case when w.is_active then b.on_hand - b.reserved else 0 end), 0)::int as available
            from inventory.inventory_balances b
            join inventory.warehouses w on w.id = b.warehouse_id
            where b.variant_id in (${sql.join(
              variantIds.map((id) => sql`${id}`),
              sql`, `,
            )}) and w.is_active = true
            group by b.variant_id`,
      );
      return new Map(rows.map((row) => [Number(row.variant_id), Number(row.available)]));
    },
    async getStockFactsByVariantIds(variantIds, executor) {
      if (variantIds.length === 0) return { balances: [], warehouses: [] };
      const rows = await resolveExec(executor).execute(
        sql`select b.variant_id, b.warehouse_id, b.on_hand, b.reserved, w.name as warehouse_name, w.is_active
            from inventory.inventory_balances b
            join inventory.warehouses w on w.id = b.warehouse_id
            where b.variant_id in (${sql.join(
              variantIds.map((id) => sql`${id}`),
              sql`, `,
            )})`,
      );
      const warehouses = new Map<
        number,
        { id: number; name: string; status: 'active' | 'inactive' }
      >();
      const balances = rows.map((row) => {
        const warehouseId = Number(row.warehouse_id);
        warehouses.set(warehouseId, {
          id: warehouseId,
          name: String(row.warehouse_name),
          status: row.is_active ? 'active' : 'inactive',
        });
        return {
          variantId: Number(row.variant_id) as never,
          warehouseId: warehouseId as never,
          onHand: Number(row.on_hand),
          reserved: Number(row.reserved),
        };
      });
      return {
        balances,
        warehouses: [...warehouses.values()] as never,
      };
    },
  };

  const pricingPort: SchoolListPricingPort = {
    async getListOffer(executor, listId, options) {
      const lockClause = options?.lock === 'share' ? sql` for share` : sql``;
      const rows = await asSqlExecutor(executor).execute(
        sql`select list_id, basis_points, starts_at, ends_at, updated_at from pricing.list_offers where list_id = ${listId}${lockClause}`,
      );
      const row = rows.at(0);
      return row ? toOfferRow(row) : undefined;
    },
    async upsertListOffer(tx, listId, terms, now) {
      const startsAtIso = terms.startsAt.toISOString();
      const endsAtIso = terms.endsAt ? terms.endsAt.toISOString() : null;
      const updatedAtIso = now.toISOString();
      const rows = await asSqlExecutor(tx).execute(
        sql`insert into pricing.list_offers (list_id, basis_points, starts_at, ends_at, updated_at)
            values (${listId}, ${terms.basisPoints}, ${startsAtIso}::timestamptz, ${endsAtIso}::timestamptz, ${updatedAtIso}::timestamptz)
            on conflict (list_id) do update
            set basis_points = excluded.basis_points,
                starts_at = excluded.starts_at,
                ends_at = excluded.ends_at,
                updated_at = excluded.updated_at
            returning list_id, basis_points, starts_at, ends_at, updated_at`,
      );
      const row = rows.at(0);
      if (!row) throw new Error('Failed to upsert test list offer');
      return toOfferRow(row);
    },
    async deleteListOffer(tx, listId) {
      await asSqlExecutor(tx).execute(
        sql`delete from pricing.list_offers where list_id = ${listId}`,
      );
    },
  };

  return { partnersPort, inventoryPort, pricingPort };
}
