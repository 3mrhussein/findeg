import { StoredShippingAddressSchema } from '@findeg/db/types';
import { PORTAL_ROLE_VALUES, ACTOR_TYPE_VALUES } from '@findeg/db/types/enum-values';
import { expect, it } from 'vitest';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import {
  ORDER_STATUSES as ORDER_STATUS_VALUES,
  PAYMENT_STATUSES as PAYMENT_STATUS_VALUES,
  PAYMENT_METHOD_TYPES as PAYMENT_METHOD_VALUES,
  ORDER_REFERENCE_PATTERN,
  orderReference,
} from '@findeg/domain';
import { orders, generateOrderReference } from '../schema/orders';
import { businessPartners, partnerInvitations, partnerMemberships } from '../schema/partners';
import { outbox } from '../schema/platform';
import { listOffers } from '../schema/pricing';
import { schoolSupplyLists, schoolSupplyListItems } from '../schema/school-lists';

it('database Order References use the domain format', () => {
  for (let i = 0; i < 32; i += 1) {
    const reference = generateOrderReference();
    expect(reference).toMatch(ORDER_REFERENCE_PATTERN);
    expect(orderReference(reference)).toBe(reference);
  }
});

it('domain-derived CHECKs retain the existing PostgreSQL SQL including the list status constraint', () => {
  const dialect = new PgDialect();
  const checks = [
    orders,
    businessPartners,
    partnerInvitations,
    partnerMemberships,
    schoolSupplyLists,
    schoolSupplyListItems,
    listOffers,
    outbox,
  ]
    .flatMap((table) => getTableConfig(table).checks)
    .map((check) => [check.name, dialect.sqlToQuery(check.value).sql]);
  expect(Object.fromEntries(checks)).toMatchObject({
    ck_orders_order_reference:
      '"orders"."orders"."order_reference" ~ \'^FE-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$\'',
    ck_business_partners_status:
      "\"partners\".\"business_partners\".\"status\" in ('onboarding', 'active', 'suspended', 'closed')",
    ck_partner_invitations_status:
      '"partners"."partner_invitations"."status" in (\'pending\', \'accepted\', \'revoked\')',
    ck_partner_memberships_status:
      '"partners"."partner_memberships"."status" in (\'active\', \'suspended\', \'ended\')',
    ck_supply_list_status:
      '"school_lists"."school_supply_lists"."status" in (\'draft\', \'published\', \'archived\')',
    ck_supply_list_item_quantity:
      '"school_lists"."school_supply_list_items"."quantity" between 1 and 999',
    ck_list_offers_basis_points: '"pricing"."list_offers"."basis_points" between 0 and 10000',
    ck_outbox_status:
      "\"platform\".\"outbox\".\"status\" in ('pending', 'processing', 'delivered', 'exhausted', 'expired')",
  });
});

it('retains the persistence-owned portal and actor classifications', () => {
  expect(ORDER_STATUS_VALUES).toEqual([
    'pending',
    'confirmed',
    'processing',
    'shipped',
    'delivered',
    'cancelled',
    'refunded',
  ]);
  expect(PAYMENT_STATUS_VALUES).toEqual(['unpaid', 'paid', 'refunded']);
  expect(PAYMENT_METHOD_VALUES).toEqual(['cod', 'card']);
  expect(PORTAL_ROLE_VALUES).toEqual(['customer', 'staff']);
  expect(ACTOR_TYPE_VALUES).toEqual(['guest', 'user', 'service']);
});

it('accepts Egyptian mobile forms from the domain and rejects the old doubled zero prefix', () => {
  expect(StoredShippingAddressSchema.shape.phone.safeParse('01012345678').success).toBe(true);
  expect(StoredShippingAddressSchema.shape.phone.safeParse('+201012345678').success).toBe(true);
  expect(StoredShippingAddressSchema.shape.phone.safeParse('+2001012345678').success).toBe(false);
});
